# Verification and development tour

Maintained summary, 8 November 2026. This replaces the active reading burden of
dated QA logs and duplicate fixture tours. It is an evidence index and reusable
check guide, not product authority or a new whole-system audit. The documentation
cleanup itself did not run product tests, change data, deploy code or certify a
device. Use the [contract map](blueprint/README.md) for the owning requirements and
the [implementation plan](blueprint/IMPLEMENTATION_PLAN.md) for current priorities.

## Today and Work capability verification

19 December 2026. This is the audit and acceptance evidence for the
[personal campus briefing and operational work contract](blueprint/THATCAMPUS_OPERATING_EXPERIENCE.md#5-today).
Today uses real connected activity and dates in the selected campus clock, plus a
small exact subset of current Work priorities. Work contains the full currently
eligible action queue, waiting and actual recent outcomes with source links and
filters. Areas expose authorized capabilities; More exposes setup and account tools.

### Capability audit

| Capability | Existing source and stabilization | Verified scope |
| --- | --- | --- |
| Timetable, Daily Plan and teaching | Exact teacher/learner/dependent effective schedule; eight civil days, no duplicate weekly periods or five-record truncation; authorized institution timetable overview | Multi-day 18-period fixture, current class, campus and department appointments, closures, revocation, no new register |
| Activities and attendance | Read-only current activities, participant and guardian linkage; existing daily/session register duties; exact recording and independent review work | Published, cancelled, overnight, pending and finalized activity states; source review handoff, campus deadlines |
| Assignments, academic offerings and electives | Existing exact learner submission, revision, reviewer and waiting queues; approved elective and finance-review handoffs | Ordinary HTTP assignment lifecycle and exact Work disappearance; privacy and no duplicate source action |
| Assessments and exams | Native owning assessment calendar, marking, moderation, publish, exam readiness and sitting; retained invigilation offers | Assigned examiner, independent moderation, school publication, published family calendar, authorized campus routes |
| Academic reports and feedback | Owner batch review, independent publication, incomplete evidence, remarks and generator waiting; exact teaching feedback response | Owner transitions and retired work; student and guardian current eligibility and deadline |
| Events, Calendar and announcements | Exact live invitation/consent/duty Work; published event/session, important date and closures agenda; actual addressed notice responses including staff without publishing rights; unread informational context | Exact recipient and family relationship, follow-up, expiry, cancellation and scope; ordinary UI acknowledgement recorded |
| Resources and borrowing | Existing question/reply; actual outstanding borrower return and named custodian waiting | Partial/full return, multiple campus and exact owner checks; separate borrower and custodian UI detail/form |
| Repairs and facilities | Existing native acceptance, progress, check, waiting and verified closure | Preserved exact owner actions/urgency and verified completion; no duplicate legacy projection |
| Dining and accommodation | Existing source-owned issue, service, offer, move, return and review; full dining horizon and dated stay transitions | No cap, exact availability and civil time, actual move context, room campus, residents and coordinators |
| In & Out, visits and transport | Existing gate approvals/visit questions; new confirmed visitor/manager schedules, exact family movement, collector duties, departure plan exceptions, pickup/return, waiting and reconciliations | Registered and shared access, revoke, role privacy, exact campus where recorded, no invented location |
| Student care and staff operations | Existing assigned case Work, leave review and coverage offers; opaque authorized care recovery and own approved leave context | Non-owner exclusion, protected care count, actual leave and scope |
| Governance and fees | Existing exact policy acknowledgement, regulatory review, private native payment/arrangement review and waiting; completed policy response | Current policy/profile authority and family finance isolation, actual acknowledgement and resolution |
| People, organization, campus setup, catalogue, virtual campus, insights, files, account and settings | Authorized domain navigation remains available; only existing source-owned unresolved obligations contribute to Work | No synthetic tasks for static configuration, browsing, or analytics; no new source simulation or Assistant capability |

Current native work owns actionable records and does not mutate state during a
workspace GET. Unlocated institutional facts stay institution-wide rather than being
assigned an invented branch. Where Core reaches its 500-row operating-day source
limit the workspace indicates incomplete coverage. Completed currently presents
recent recorded repair verification and notice/policy acknowledgement outcome
sources; detailed histories of other domain actions remain in their owning screens.
Fees, Assistant and Simulation preserve current availability restrictions; this work
adds no features to the paused capabilities.

### Fresh acceptance evidence

- [Before screenshots](../artifacts/today-work-coverage/before/contact-sheet.png) and
  [baseline receipts](../artifacts/today-work-coverage/before/baseline.json) are from
  the prior hosted **synthetic** coaching fixture, with read-only sessions.
- [After mobile](../artifacts/today-work-coverage/after/contact-sheet-mobile.png) and
  [after desktop](../artifacts/today-work-coverage/after/contact-sheet-desktop.png)
  show the compiled current app on an isolated local restored synthetic database.
  The eight accounts cover director, teacher, student, guardian, administration,
  operations, reception and counselling at 393×852 and 1280×800. Each authenticated
  manifest retained the exact actor/institution, priority identities, full eligible
  schedule and complete coverage without unexpected origins, runtime/API errors or
  horizontal overflow. The [real browser receipt](../artifacts/today-work-coverage/after/after.json)
  records the checks and actual UI acknowledgement, which removed the exact item from
  Work and appeared as Completed. [Rendered control verification](../artifacts/today-work-coverage/after/controls-verified.json)
  exercised search, Area, priority, due/added date, Waiting and agenda expansion.
  [Borrower and custodian detail checks](../artifacts/today-work-coverage/after/return-actions-verified.json)
  verify role-specific actions without recording a physical return.
- [Core composition](../artifacts/today-work-coverage/core-projection-tests.log)
  passed 85 tests; [dining projection](../artifacts/today-work-coverage/dining-projection-tests.log)
  passed four distinct tests plus the rerun manifest suite. [Academic owners](../artifacts/today-work-coverage/academic-owner-tests.log)
  passed 57 (1 conditional Simulation skip). [Operations owners](../artifacts/today-work-coverage/operations-owner-tests.log)
  passed 86 (3 conditional Simulation skips), with [two extra focused checks](../artifacts/today-work-coverage/operations-final-focused.log)
  including a registered visit. [Community owners](../artifacts/today-work-coverage/community-owner-tests.log)
  passed 12, and [mapping checks](../artifacts/today-work-coverage/community-mapping-tests.log)
  passed 5. [Authenticated HTTP](../artifacts/today-work-coverage/authenticated-http-tests.log)
  passed 32 across six suites; the conditional policy world check stays skipped.
  [Private assignment and finance handoffs](../artifacts/today-work-coverage/handoff-http-first-run.log)
  passed five more tests. A stale independent reviewer harness initially refused
  startup on an unreviewed lifecycle hook; migrating the test to the existing
  common isolated AppModule harness retained the guard and [passed the actual
  review handoff](../artifacts/today-work-coverage/activity-review-http-tests.log).
- [Mobile tests](../artifacts/today-work-coverage/mobile-tests.log) passed 2,443,
  [shared context and parser tests](../artifacts/today-work-coverage/mobile-focused-tests.log)
  passed 18 (included in the total). Backend and mobile typechecks, the reviewed
  conformance gate, backend build and [web export](../artifacts/today-work-coverage/web-build.log)
  passed. The existing isolated local preview on `http://localhost:8082` was refreshed
  and returned HTTP 200; the unauthenticated workspace endpoint returned its expected 401.
  [Authenticated preview health](../artifacts/today-work-coverage/preview-health.json)
  verified the current manifest and exact priority schema on port 8082.
- The candidate branch based on the deployed customer source also passed
  [2,436 mobile tests](../artifacts/today-work-coverage/branch-mobile-tests.log),
  both typechecks and the [reviewed backend build gate](../artifacts/today-work-coverage/branch-build.log).
  The local sales-enabled source includes seven additional mobile tests.

The browser role matrix uses fictional coaching data, additional owner fixtures
exercise school/class and institution-wide roles with campus, family and privacy
boundaries. Hardware iOS/Android and synthetic school/university full role tours
are separate acceptance activities. The isolated acceptance run wrote only to disposable test data.

### Dedicated sales demonstration release

The earlier Aaroh Learning Centre workspace release served revision
`thatcampus-sales-demo-workspace-c448e30b42fc` (source `c448e30b42fc8cec9fafe9600360cad317a9814a`)
with 100% traffic and ready database/events. The [build](../artifacts/today-work-coverage/sales-demo-build.json),
[candidate](../artifacts/today-work-coverage/sales-demo-candidate.json) and
[final traffic verification](../artifacts/today-work-coverage/sales-demo-final-verification.json)
retain the immutable release and dedicated runtime identity. The existing sales data
was preserved, and all eight actual account browser sessions were read-only apart from
normal login/logout. The public Sales demo entry is functional. Each account's exact
pending announcement source was available in Work, the daily agenda reflected the
existing connected activities, and both viewport sizes rendered without page or API
errors, overflow or unexpected origins. The director's existing faculty huddle,
faculty interview, mock-test review, learner progress and assignment-review work
remained visible. See the [actual live role matrix](../artifacts/today-work-coverage/live-final/summary.md),
[live mobile Today](../artifacts/today-work-coverage/live-final/contact-sheet-today-mobile.png),
[live mobile Work](../artifacts/today-work-coverage/live-final/contact-sheet-work-mobile.png)
and [full public receipt](../artifacts/today-work-coverage/live-final/receipt.json).
The tagged candidate's existing fixed browser origin check was retained; native
candidate role checks passed and the ordinary public-origin browser acceptance
passed after promotion. The customer app2 deployment was outside this release.

The dedicated source also passed [2,443 mobile tests](../artifacts/today-work-coverage/sales-mobile-tests.log),
both typechecks, [backend build](../artifacts/today-work-coverage/sales-build.log),
[iOS bundle export](../artifacts/today-work-coverage/sales-ios-export.log) and
[Android bundle export](../artifacts/today-work-coverage/sales-android-export.log).
Native hardware installation and device testing remain separate acceptance checks.


## Published virtual campus viewer experience

The owner reported that tapping a map item opened a shallow panel with the
useful actions hidden beneath general map tools. The [pre-change school audit](../artifacts/virtual-campus-viewer-revamp/baseline/receipt.json)
records twelve rendered mobile/desktop views, including cropped initial campus,
incorrect lab title and floor content below the dock. [Actual marker taps](../artifacts/virtual-campus-viewer-revamp/baseline-markers/receipt.json)
reproduced the general tools panel on selection from the campus map. The user's
coaching screenshot established the same observed hierarchy problem.

The published workspace now fits the whole campus on first entry. Focused map
navigation gives its space to the drawing and retains shared Back. The mobile
sheet opens at a useful resting height with a named selection, status and
visible next actions before scroll. It supports tap or drag expansion and collapse;
the desktop inspector is independent of the canvas. Marker records are distinct
from the layer picker, exact room and resource titles replace the previous
building title, floor choice uses a compact picker, and authorized actions remain
bound to their original domain owners. Current equipment status, pending source
loads and unavailable evidence have distinct states. The selection bubble avoids
activity badges, and wheel zoom is scoped to the dedicated map, preserving the
Today preview's ordinary scroll behavior. The owning interaction contract is
[CAMPUS_VISUAL_SCENES](blueprint/CAMPUS_VISUAL_SCENES.md).

- [Exact final visual walkthrough](../artifacts/virtual-campus-viewer-revamp/final-exact/receipt.json)
  has 21 screenshots and 19 checks on 393×852 phones and 1280×800 desktop.
  [Mobile building](../artifacts/virtual-campus-viewer-revamp/final-exact/mobile-building.png),
  [compact floor picker](../artifacts/virtual-campus-viewer-revamp/final-exact/mobile-floor-picker.png),
  [room](../artifacts/virtual-campus-viewer-revamp/final-exact/mobile-room.png)
  and [equipment](../artifacts/virtual-campus-viewer-revamp/final-exact/mobile-resource.png)
  show the exact entity and first-view actions. The equipment report handoff
  opens the existing Facilities composer with exact holding and place; no report
  was submitted. Actual desktop wheel zoom and panel scroll isolation passed.
- [Actual canvas interactions](../artifacts/virtual-campus-viewer-revamp/final-map-taps/receipt.json)
  captured 12 screens and 13 checks including mobile touch grabber resizing,
  direct building and marker taps, and switching between selected records and
  general tools. [Mobile marker](../artifacts/virtual-campus-viewer-revamp/final-map-taps/mobile-marker.png)
  and [desktop marker](../artifacts/virtual-campus-viewer-revamp/final-map-taps/desktop-marker.png)
  show exact visible records and the source-owned action without hiding the
  selected activity badge. The [scoped member receipt](../artifacts/virtual-campus-viewer-revamp/final-member/receipt.json)
  records three screens and four checks excluding manager summaries and admin
  controls. Across the three final receipts, no API, page, unexpected network or
  business mutation errors occurred. All school proof used a disposable restored
  fictional school; the [cleanup receipt](../artifacts/virtual-campus-viewer-revamp/isolated-school-cleanup-receipt.json)
  verifies its exact retirement without touching 8082 or 8001. Earlier diagnostic
  attempts with cold Metro or pending layer state are recorded separately; final
  proof waited for the real exact publication and 127 assets/four open manager
  issues. The final source is bound by [source hashes](../artifacts/virtual-campus-viewer-revamp/final-exact/source-hashes.json).
- The [sealed mobile regression](../artifacts/virtual-campus-viewer-revamp/sealed-mobile-regression.log)
  passed 2,477 tests. [Typecheck](../artifacts/virtual-campus-viewer-revamp/sealed-mobile-typecheck.log),
  [iOS export](../artifacts/virtual-campus-viewer-revamp/sealed-ios-export.log)
  and [conformance lock](../artifacts/virtual-campus-viewer-revamp/sealed-conformance.log)
  passed. The [8082 authenticated final preview](../artifacts/virtual-campus-viewer-revamp/feedback-preview-final/receipt.json)
  verifies the lazy map bundle, actual selected building actions and compact
  floor picker on the retained synthetic feedback database. The product has no
  new business write path in this refinement.
- [Published sales verification](../artifacts/virtual-campus-viewer-revamp/sales-release/final-deployment-receipt.json)
  confirms revision `thatcampus-sales-demo-viewer-864ed600ba32`, serving all
  traffic on source `864ed600ba327c850ab75e167e6067f8f3b24e7f`. The candidate
  passed 32 native HTTP checks and seven public HTTP checks. The hosted
  browser walkthrough captured 46 screenshots and passed 45 checks across
  393×852 mobile and 1280×800 desktop, including the school and the original
  [Aaroh coaching report](../artifacts/virtual-campus-viewer-revamp/sales-release/coaching/receipt.json).
  The [coaching marker](../artifacts/virtual-campus-viewer-revamp/sales-release/coaching/mobile-marker.png)
  opens the exact six issues and seven updates, and the two-floor picker,
  room details and equipment report handoff work. All final browser sessions
  passed with zero API or page errors, unexpected network origins or business
  mutations. Existing source permissions and the no-route state were confirmed.
- [Signed iPhone build 53](../artifacts/virtual-campus-viewer-revamp/iphone-build53/compiled-receipt.json)
  and [installation proof](../artifacts/virtual-campus-viewer-revamp/iphone-build53/install-receipt.json)
  confirm `app.thatcampus.mobile` 0.1.0 build 53 on the paired iPhone 15,
  upgraded from 52 in place without uninstalling or resetting app data. Exact
  installed-build readback and CoreDevice process launch succeeded. The
  rendered walkthrough was performed in phone-sized and desktop browsers.
  Physical-device navigation beyond the observed launch was not exercised.
- [Customer release verification](../artifacts/virtual-campus-viewer-revamp/customer-release/ci-verification-receipt.json)
  passed standard workflow 50470839791 from source
  `d73ff19debf3a6c2cfedc5dc2ca7d96cdcc36e75`: 626 backend tests, 37 additional
  backend tests, 363 real PostgreSQL tests with none skipped, 2,464 universal
  application tests on the customer branch and 45 release guards. Strict
  conformance, type/build checks and web export passed. The [deployment receipt](../artifacts/virtual-campus-viewer-revamp/customer-release/release.json)
  confirms the immutable candidate promotion and native/web release smoke.
  The [public readiness receipt](../artifacts/virtual-campus-viewer-revamp/customer-release/public-readiness-receipt.json)
  independently confirms the same release at app2, healthy database and events,
  working login and anonymous workspace refusal. No customer business records
  were changed by these checks.

## Today live campus and staff leave verification

The owner requested a scroll-revealed live campus on Today and correction of the
school fixture's remaining leave/visual findings. [Before screenshots](../artifacts/today-campus-live/audit/)
were captured in the published school account on 19 December. The bare published
map had separate activity controls and an admin evidence view with 20 unlocated
records. The facility role audit found four open school repairs, but the principal
was unable to read the private participant cases. These are different source scopes.

Today starts with the date and time, with the campus tucked above the normal
scroll range. Pulling down or selecting the map icon reveals a full-bleed campus
window containing its markers and icon controls. Scrolling back into the briefing
hides it. There is no separate Today heading or map header, legend or detail panel.
The drawing, operations fetches and renderer are deferred until reveal. Preview
gestures allow parent scrolling, and exact publication/campus/world access is confirmed.
The full viewer's default combined live activity uses reviewed place ancestry,
exact source links, authorized anonymous manager issue totals, and known current
planned load against room capacity. Private repair case details remain restricted.
When a source cannot load its status is explicit; no planned activity is presented
as physical presence or an unknown metric as zero. Campus KPIs retain their actual
scope, availability and source. The current school has four manager-visible open
issues, one urgent and one awaiting verification, with two upcoming leadership
activities in the same map view. Red and amber marker counts show actual issue
counts, while selected source groups retain the complete record count.

- [Isolated browser receipt](../artifacts/today-campus-live/local/receipt.json)
  verifies owner, teacher, operations, guardian and student in a restored fictional
  school with 21 captured rendered views. The owner never loaded the published
  drawing or operations while hidden. The test uses actual touch swipes and desktop
  mouse wheel, then the accessible button and full viewer. No unexpected destination,
  business mutation, API/JS error or horizontal overflow was observed.
  [Mobile overview](../artifacts/today-campus-live/local/owner-today-live-mobile.png),
  [dark student map](../artifacts/today-campus-live/local/student-today-live-mobile.png)
  and [desktop overview](../artifacts/today-campus-live/local/owner-today-live-desktop.png)
  document the initial combined live marker presentation. The final count refinement
  also distinguishes an issue count from planned records in a mixed group.
- The first headerless map-only refinement has a separate [rendered browser receipt](../artifacts/today-campus-live/refined-local/receipt.json),
  based on ten current mobile/desktop views. The [mobile view](../artifacts/today-campus-live/refined-local/owner-map-only-mobile.png),
  [desktop view](../artifacts/today-campus-live/refined-local/owner-map-only-desktop.png)
  and [guardian dark view](../artifacts/today-campus-live/refined-local/parent-map-only-mobile.png)
  show the actual full-width map followed by the date and time. Touch and wheel
  reveal/hide, explicit controls, zero hidden publication/operation fetches and
  guardian exclusion of the manager issue layer passed. An independent
  [marker tap receipt](../artifacts/today-campus-live/refined-local/marker-tap-receipt.json)
  verifies selection of the exact authorized record group and removal of that
  selection by All layer records. No horizontal overflow or unexpected browser,
  API, network or business mutation errors were recorded.
  The headerless [mobile regression](../artifacts/today-campus-live/checks/refined-mobile-test.log)
  passed 2,469 tests with [typecheck](../artifacts/today-campus-live/checks/refined-mobile-typecheck.log),
  [iOS export](../artifacts/today-campus-live/checks/refined-ios-export.log) and
  [Android export](../artifacts/today-campus-live/checks/refined-android-export.log)
  passing. These screenshots retain the earlier 300/370-point window and illustrative surroundings; the compact preview is verified separately.
- The earlier compact cutout preview fits the authored campus elements and markers in a
  210-point mobile and 240-point desktop window, suppressing the illustrative
  exterior landscape and using the theme's neutral row background. Actual mapped
  trees and facilities remain on the drawing. The full viewer retains its existing
  presentation. [Final browser receipt](../artifacts/today-campus-live/lean-local-visible/receipt.json),
  [mobile](../artifacts/today-campus-live/lean-local-visible/owner-map-only-mobile.png),
  [desktop](../artifacts/today-campus-live/lean-local-visible/owner-map-only-desktop.png)
  and [dark guardian](../artifacts/today-campus-live/lean-local-visible/parent-map-only-mobile.png)
  verify its eight rendered screens. A separate [marker tap](../artifacts/today-campus-live/lean-local-final/marker-tap-receipt.json)
  opens the exact authorized building group. Actual touch [reveal](../artifacts/today-campus-live/lean-local-final-2/owner-swipe-reveal-mobile.png)
  and [hide](../artifacts/today-campus-live/lean-local-final-2/owner-swipe-hide-mobile.png)
  are retained from a gesture run whose follow-on automated click failed because
  the date row was scrolled offscreen. The first run used a stale browser bundle;
  the next had an insufficient hide gesture. These are historical failures; the
  final explicit-control run and separate gesture screenshots verify the compact
  layout with no unexpected business mutations. This cutout presentation was
  superseded at the owner’s request; the following immersive preview restores the
  surrounding landscape with a tight campus camera. The earlier
  [mobile regression](../artifacts/today-campus-live/checks/lean-mobile-test.log)
  passed 2,469 tests, and both [iOS](../artifacts/today-campus-live/checks/lean-ios-export.log)
  and [Android](../artifacts/today-campus-live/checks/lean-android-export.log) exports passed.
- The owner subsequently clarified that the landscape should remain immersive and
  only the camera should fit the campus. The earlier cutout was published to the
  dedicated sales service ([superseded release receipt](../artifacts/campus-presentation-fix/lean-sales-final-deployment-receipt.json)).
  The corrected compact map retains landscape context with smaller naturally
  clustered trees, clearings and a gentler river. Its fixed camera uses only the
  actual rendered asset bounds. [Geometry evidence](../artifacts/today-campus-live/immersive-frame-receipt.json)
  verifies identical authored geometry with and without decorative surroundings,
  with the campus occupying 186 of 210 mobile points and 214 of 240 desktop
  points. [Final local browser receipt](../artifacts/today-campus-live/immersive-local-final/receipt.json)
  covers eight views with no API/browser/egress errors or unexpected business
  mutations and zero hidden operation/publication reads. The [mobile](../artifacts/today-campus-live/immersive-local-final/owner-map-only-mobile.png),
  [desktop](../artifacts/today-campus-live/immersive-local-final/owner-map-only-desktop.png)
  and [dark guardian](../artifacts/today-campus-live/immersive-local-final/parent-map-only-mobile.png)
  screenshots document the corrected presentation. The [focused rendering tests](../artifacts/today-campus-live/checks/immersive-surroundings-tests.log)
  passed 15 cases including deterministic landscaping, canopy clearance, physical
  size limits across different campus scales and preservation of authored geometry.
  [Full mobile regression](../artifacts/today-campus-live/checks/immersive-mobile-test.log)
  passed 2,469 tests and [typecheck](../artifacts/today-campus-live/checks/immersive-mobile-typecheck.log) passed.
- The corrected immersive layout was published to the dedicated sales service on
  exact release `2ab27646b2011acdfafab9f4eff95429d57581db`. The
  [immutable rollout receipt](../artifacts/campus-presentation-fix/immersive-sales-final-deployment-receipt.json)
  records 25 candidate checks, seven public smoke checks, the role-scoped actual
  owner and guardian browser maps, and 11 rendered screenshots including the
  [public marker tap](../artifacts/today-campus-live/immersive-public/marker-tap-receipt.json).
  [Published mobile](../artifacts/today-campus-live/immersive-public/owner-map-only-mobile.png)
  and [desktop](../artifacts/today-campus-live/immersive-public/owner-map-only-desktop.png)
  visibly retain the surrounding landscape and compact authored-campus framing.
  An additional [published gesture receipt](../artifacts/today-campus-live/immersive-public-gestures/receipt.json)
  passed the actual mobile touch reveal and hide, explicit map control after
  returning to the date row, desktop wheel reveal and the full viewer.
  The same verified candidate preserved the confirmed principal leave authority,
  approved leave and pending teacher request. No hosted business mutations or
  schema migrations were run in the dedicated rollout. Both final
  [iOS](../artifacts/today-campus-live/checks/immersive-ios-export.log) and
  [Android](../artifacts/today-campus-live/checks/immersive-android-export.log)
  exports passed. An independent [8082 authenticated browser receipt](../artifacts/today-campus-live/feedback-immersive-final-api-auth/receipt.json)
  confirms the final lazy canvas module loaded, a 393×210 rendered preview and
  zero API/browser errors against the retained isolated feedback database.
  [School preview cleanup](../artifacts/today-campus-live/immersive-public/school-isolated-preview-cleanup-receipt.json)
  records retirement of the exact disposable school database and no changes to
  the feedback or local development service processes.
- The first complete customer verification attempt ran all 363 PostgreSQL cases;
  [362 passed and one failed](../artifacts/today-campus-immersive/customer-regression-failure-receipt.json).
  The elective change fixture previously relied on reading the workspace to create
  a future attendance register. The new passive projection intentionally does not
  write records. The corrected integration test asserts that both discovery and
  first-mark preview leave the register absent; the ordinary authorized first-mark
  command creates the exact roster and invalidates the old Finance approval. The
  final enrollment, independent history and idempotency assertions are retained.
  [Baseline failure reproduced](../artifacts/today-campus-immersive/elective-regression-before.log)
  and [all six corrected isolated tests passed](../artifacts/today-campus-immersive/elective-regression-after.log).
  This is a test-fixture correction; no production business behavior was changed.
- The final customer release `c6058f6956826c7288a45d7b01d3fdfaf071f049`
  passed the complete [GitHub verification and deployment](../artifacts/today-campus-live/customer-deployment/ci-verification-receipt.json)
  in run 50464014652: 626 fast backend tests, 37 additional backend tests,
  363/363 actual PostgreSQL cases with zero skipped/todo, 2,457 mobile tests on
  the customer branch, 45 release-guard tests and the web export. The 2,469
  mobile cases in the separate sales-compatible local source were verified above.
  The [guarded deployment receipt](../artifacts/today-campus-live/customer-deployment/release.json)
  records the exact immutable image, migration execution and successful
  before/after/public candidate smoke checks. [Independent public verification](../artifacts/today-campus-live/customer-deployment/public-readiness-receipt.json)
  confirms the exact released SHA, database/event readiness, login and anonymous
  workspace denial on app2. Earlier customer CI runs cancelled before promotion
  for revised visual directions remain superseded. The subsequent [iPhone build 52 receipt](../artifacts/today-campus-live/checks/iphone52-install-receipt.json)
  confirms the signed Release build, in-place upgrade from 51, exact installed
  build readback and successful launch on the physical iPhone 15. The device
  was not used for further workflow or gesture acceptance in this install.
- [Rendered map correction](../artifacts/campus-presentation-fix/published-map-receipt.json)
  verifies distinct classroom names at mobile and desktop fit and preservation of
  the exact step-free room destination while changing floors. The
  [reviewed first-floor screenshot](../artifacts/campus-presentation-fix/campus-desktop-step-free-first-floor.png)
  shows the highlighted route without the erroneous generic ancestor warning.
- [Scoped managed issue receipt](../artifacts/campus-presentation-fix/managed-issue-visibility-receipt.json)
  verifies the principal's four anonymous open reports, four exact operations
  participant reports with no duplicates, one student-authorized own report and
  no guardian manager summary. [Backend projection and PostgreSQL tests](../artifacts/campus-presentation-fix/live-marker-backend-tests.log)
  passed 9 cases, including mandatory base authorization, independent partial
  layers, site scope, privacy and exact location. The
  [published map HTTP and activity integration suite](../artifacts/today-campus-live/checks/campus-http-and-view-tests.log)
  passed all five cases after binding both application and migration URLs to a
  correctly named isolated database.
- A new bounded Governance-owned internal staff leave delegation is proposed by
  a campus-wide administrator, reviewed by an independent administrator against
  exact source/office/staff revisions, and only then activates the named authority.
  The exact approver enables the existing Request delivery route. Existing leave
  policy, decision, cover, source authorization and idempotency remain authoritative.
  [Leave integration](../artifacts/sales-demo-school/leave-authority-integration.log)
  passed nine cases with one pre-existing simulation-target-dependent skip.
  [Local school rehearsal](../artifacts/today-campus-live/checks/local-staff-leave-receipt.json)
  used the actual school owner, deputy and teacher and ordinary endpoints, 40
  checks, exact replay, one approved future leave and one submitted pending leave.
  [Setup screen](../artifacts/campus-presentation-fix/staff-leave-approval-setup.png)
  and [document form](../artifacts/campus-presentation-fix/staff-leave-approval-draft.png)
  were rendered at 393×852. The [hosted staff leave receipt](../artifacts/sales-demo-school/hosted-staff-leave-receipt.json)
  records 40 API checks and six exact replays on the dedicated fictional school,
  including independent delegation approval, a teacher request approved for 22
  December and a pending request for 24 December.
- [Full mobile regression](../artifacts/campus-presentation-fix/full-mobile-regression-final.log)
  passed 2,468 tests; [mobile typecheck](../artifacts/campus-presentation-fix/full-mobile-typecheck-final.log),
  [backend build](../artifacts/today-campus-live/checks/backend-build.log),
  and [conformance lock](../artifacts/today-campus-live/checks/conformance.log)
  passed. [8082 refresh](../artifacts/campus-presentation-fix/feedback-preview-refresh-receipt.json)
  preserves the existing isolated feedback test database, with page/config 200,
  sales PIN disabled and unauthenticated workspace 401. The school-only acceptance
  preview is separately isolated. The [final authenticated 8082 check](../artifacts/today-campus-live/checks/feedback-preview-readiness.json)
  passed sign-in, campus directory and workspace reads against the same isolated
  feedback store. Its event worker remains intentionally disabled to preserve
  existing tester data, so the event readiness endpoint returns 503.

The final review also corrected 19 release lint findings in the existing
Today/Work code and new projection mocks. [Final lint gate](../artifacts/today-campus-live/checks/customer-lint-final.log)
accepted only 34 unchanged baseline errors, with zero new errors or warnings.
[Fast backend tests](../artifacts/today-campus-live/checks/backend-fast-tests.log)
passed 626 cases. [iOS export](../artifacts/today-campus-live/checks/ios-export.log)
and [Android export](../artifacts/today-campus-live/checks/android-export.log)
passed for the sales-compatible shared sources. No physical device installation
or gesture hardware acceptance was performed in this release.

During the first local HTTP test setup, the ordinary migrator inherited the local
`.env` migration URL while only the application URL was overridden. It applied
92 existing migrations (290–381) to local `thatcampus_live`. The
[incident receipt](../artifacts/today-campus-live/checks/local-migration-incident.json)
records the exact target, timestamps and unchanged hosted target boundary. Business
record equivalence of that local database is unverified; no rollback was attempted.
The local 8001 and public customer readiness reads returned 200. The migration
entry now enforces matching disposable URLs whenever either environment denotes
`test`, even without the explicit isolated flag. All
[five migration policy tests](../artifacts/today-campus-live/checks/migration-guard-tests.log)
passed. The first failed test run is retained as historical evidence; the correctly
bound fresh test run passed. No additional Simulation expansion is claimed.

## Sales demonstration fixture: Meridian Institute of Engineering & Technology

The 20 December 2026 fictional engineering institution has three active campuses:
Coimbatore (Tamil Nadu), Srinagar (Jammu and Kashmir), and Lucknow (Uttar Pradesh).
Each campus has 360 adult learners, twelve intake groups, and its own academic
calendar. The 1,080 learners are enrolled as canonical people in three four-year
B.Tech programmes (Computer Science and Engineering, Electronics and Communication
Engineering, Mechanical Engineering). There are 76 active staff and 41 verified
accounts, including 17 designated sales chooser roles and 24 additional teaching
accounts. The 2026–27 odd semester uses a realistic 18-credit weekly structure
with four theory courses and one practical per intake. This is fictional
showcase data. The educational structure draws on the [AICTE model curriculum](https://aicte-qa.aicte-india.org/sites/default/files/Final_Mechanical%20Engg.pdf#page=17),
[Anna University academic regulation](https://www.annauniv.edu/pdf/B.E%20-%20B.Tech%20Academic%20Regulations%202023%20%28Revision%201%2C%202024%29.pdf#page=7)
and [NIT Srinagar UG manual](https://www.filetrack.nitsri.ac.in/uploaded_files/UG_MANUAL.pdf#page=15).
It carries no claim of actual affiliation, accreditation or regulatory compliance.
See the [foundation receipt](../artifacts/sales-demo-institute/foundation-receipt.json).
No legacy school class or student identity was created for an adult college learner.

### Connected academic and operational records

- [Academic](../artifacts/sales-demo-institute/academics-receipt.json),
  [attendance](../artifacts/sales-demo-institute/attendance-receipt.json),
  [results](../artifacts/sales-demo-institute/results-receipt.json),
  [assignment](../artifacts/sales-demo-institute/assignments-receipt.json) and
  [assessment work](../artifacts/sales-demo-institute/assessment-work-receipt.json)
  receipts verify 60 catalogue subjects, 180 published course offerings, 5,400
  course enrollments, 648 weekly sessions (720 contact hours), 186 attendance
  registers with 5,580 marks, 180 published continuous assessments, 36 SGPA report
  batches covering all 1,080 learners, and 186 published assignments. Six attendance
  registers await review. Each campus has an independently accepted exam sitting
  for 30 candidates and a formative assessment with marking in progress. The
  bounded attendance history covers sampled December teaching dates.
- [Operations](../artifacts/sales-demo-institute/operations-receipt.json) and
  [agenda](../artifacts/sales-demo-institute/agenda-receipt.json) receipts verify
  31 resource types, 770 holdings representing 10,292 units, twelve loans in
  different states, fifteen repair cases across five lifecycle stages, nine
  visits, 36 four-bed hostel rooms, 90 stay records, daily and weekly dining,
  campus activities, four calendar dates, three staff notices and independently
  reviewed staff leave with approved and pending examples. Two restricted-care
  intakes are visible only to their authorized counsellor.
- The [finance receipt](../artifacts/sales-demo-institute/finance-receipt.json)
  verifies 1,134 synthetic INR invoices and 45 independently reviewed offline
  payments, with paid, partial and outstanding examples. Online collection is
  disabled. Adult learner self-payer access remains gated by a verified adopted
  fee authority. The current institution profile exposes no such eligible
  decision route, so the three learners correctly receive a refusal. The
  college's policy pack has no applicable published policy families, the legacy
  notice learner audience requires school enrollment, and protected care supports
  school-student or unlinked intake. These were the product coverage gaps at
  initial fixture publication. The [college workflow follow-up](#college-role-workflow-completion)
  records the later implementation and acceptance of these four capabilities.
- Three [published virtual campuses](../artifacts/sales-demo-institute/layout-receipt.json)
  retain 177 canonical places, 497 exactly mapped individual holdings, 201 walking
  paths, 39 vertical connectors and 4,471 editable elements. The environments use
  campus-specific site arrangements, materials, trees, sports grounds, landscaped
  walkways, interiors and actual authorized operational markers. See rendered
  [Coimbatore](../artifacts/sales-demo-institute/local-final/TN-desktop-campus.png),
  [Srinagar](../artifacts/sales-demo-institute/local-final/JK-desktop-campus.png)
  and [Lucknow](../artifacts/sales-demo-institute/local-final/UP-desktop-campus.png),
  and a [laboratory room](../artifacts/sales-demo-institute/local-final/TN-laboratory-room.png).

### Local verification and release preparation

The [initial concurrent read proof](../artifacts/sales-demo-institute/local-concurrency-before-fix/browser-receipt.json)
found PostgreSQL deadlocks during overlapping timetable occurrence materialization.
The scheduling service now acquires the existing institution schedule lock before
retaining occurrences and projections. Its source-scoping tests passed (4/4),
and the real PostgreSQL unified planning suite passed (23/23), with the
[backend build and conformance check](../artifacts/sales-demo-institute/backend-checks/backend-build.log)
passing. This changes no product permissions, roster logic or simulation feature.

The [post-fix native receipt](../artifacts/sales-demo-institute/local-final/native-receipt.json)
records 41/41 account passes and 208 requests, including simultaneous personal and
operational map calls, exact student result/loan/stay access, staff role-specific
work and denied cross-tenant/unrelated learner access. The
[post-fix browser receipt](../artifacts/sales-demo-institute/local-final/browser-receipt.json)
records 41 rendered screens, 22 checks, zero unexpected API errors or origins, no
unauthorized mutations and zero horizontal overflow. The ordinary worker
[settled 10,148 events](../artifacts/sales-demo-institute/ordinary-worker-receipt.json)
with no pending events, dead letters or active seed sessions. The locally sealed
snapshot remains private; its digest is recorded in the
[snapshot receipt](../artifacts/sales-demo-institute/settled-snapshot.json).
The [atomic transfer rehearsal](../artifacts/sales-demo-institute/append-rehearsal-receipt.json)
verified 423,596 donor rows across 186 tables and preserved hashes of all 450
existing destination tables. Only destination-global allocation identifiers and
reserved delivery cursors are transported into fresh, disjoint ranges; inverse
hashes recover the original donor content and exact retained references. The
[retained scope checks](../artifacts/sales-demo-institute/retained-scope-proof.json)
verify the original member-invitation, course, fee, accommodation, custody,
repair and published-asset links. The rehearsal preserved all 10,148 event-source
verdicts and 2,234 recipient verdicts. Twenty historical recipient verdicts were
no longer current in both snapshots and remained refused. A pre-statistics merged
read exceeded the local API timeout; after ordinary database statistics refresh,
the [merged runtime checks](../artifacts/sales-demo-institute/merged-receipt.json)
passed the exact coaching owner, school owner, engineering owner and all three
engineering student identities with their own result and map reads. The [hosted transfer](../artifacts/sales-demo-institute/hosted-append-receipt.json)
committed the exact 423,596 rows with the same 450-table preservation and native
verdict hashes, including the destination's runtime timezone. Its first attempt
rolled back on a recipient-verification statement timeout. Updating bulk-load
planner statistics and evaluating the same full recipient set by source module
produced the successful transfer. No business data from either existing demo
changed during the append.

The [initial zero-traffic candidate](../artifacts/sales-demo-institute/initial-candidate/native-receipt.json)
passed director, administrator and faculty checks and the two retained demo
owners, but concurrent student map reads timed out. This exposed repeated
per-occurrence roster expansion. The scheduling owner now retrieves captured
rosters in bounded batches with exact effective dates, including empty captured
rosters. The map reads published expectations and rechecks each exact retained
teaching session against the same owning authority, materializing only that
session's own plan when required. [Unit tests](../artifacts/sales-demo-institute/backend-checks/batched-roster-and-personal-map-unit.log)
passed 23/23 and [real PostgreSQL tests](../artifacts/sales-demo-institute/backend-checks/performance-owning-domain-integration.log)
passed 29/29. The [merged performance check](../artifacts/sales-demo-institute/merged-performance-receipt.json)
measured the director's three maps together in 843 ms and each student's concurrent
map endpoints in 383–392 ms on local data. The post-fix [full native regression](../artifacts/sales-demo-institute/local-perf/native-receipt.json)
passed all 41 accounts, with a maximum measured request of 2.169 s while the
browser was active. The [post-performance browser walkthrough](../artifacts/sales-demo-institute/local-perf/browser-receipt.json)
passed all 41 screens and 22 checks against the merged fixture, with no
unexpected API errors, origins, mutations or overflow.

### Published engineering sales demo

The final [cloud build](../artifacts/sales-demo-institute/deployment/build.json)
passed and the [zero-traffic candidate](../artifacts/sales-demo-institute/deployment/candidate-config.json)
verified the exact three-slot catalogue, retaining the existing PIN secret and
runtime configuration. The [candidate native run](../artifacts/sales-demo-institute/candidate/native-receipt.json)
passed all 17 engineering PIN account choices and the two retained demo owners.
The first fast account tour correctly reached the shared ten-per-minute selection
limit; its [429 receipt](../artifacts/sales-demo-institute/candidate-rate-limited/native-receipt.json)
and [paced remainder](../artifacts/sales-demo-institute/candidate-remainder/native-receipt.json)
are retained separately. No rate or permission limit was changed. The final
candidate's maximum assessed request was 4.727 seconds.

[Production sales promotion](../artifacts/sales-demo-institute/deployment/promotion.json)
put `thatcampus-sales-demo-institute-bd09346f08a7` at 100% traffic, immutable release
`bd09346f08a7fe47476c11dd52bb1dd0bcf24a22`, with the temporary candidate tag removed.
[Public health](../artifacts/sales-demo-institute/deployment/public-health.json)
confirms the sales release and PIN config are ready and the customer service
remains on its previous release. The [public native smoke](../artifacts/sales-demo-institute/hosted-native/native-receipt.json)
verified the institute director, all three campus students, accounts officer,
hostel warden and the two retained demo owners. Its maximum assessed request
was 3.701 seconds. The [public browser walkthrough](../artifacts/sales-demo-institute/live/browser-receipt.json)
passed 20 screens, 10 checks and 3 signed-out sessions, with zero unexpected API
errors, origins, mutations or horizontal overflow. It exercised the three-demo
PIN selector, the engineering account chooser, director workspace, all three
published campus maps, a mapped laboratory and exact repair handoff, student
results and faculty marking. See the live [chooser](../artifacts/sales-demo-institute/live/three-demo-chooser.png),
[Coimbatore](../artifacts/sales-demo-institute/live/TN-desktop-campus.png),
[Srinagar](../artifacts/sales-demo-institute/live/JK-desktop-campus.png),
[Lucknow](../artifacts/sales-demo-institute/live/UP-desktop-campus.png) and
[student progress](../artifacts/sales-demo-institute/live/TN-student-results.png).
The ordinary iPhone build's dynamic sales catalogue consumes the new slot;
no native installation or physical-device walkthrough was performed in this
fixture cycle. See the follow-up for the four college workflow gaps.

## Input typography and administrator entry

The 20 December native sign-in report showed excessive placeholder tracking and
clipping. Source inspection found a 12-point spacing override on the PIN input;
the shared editable fields did not explicitly reset tracking. The correction
removes the override, explicitly resets shared field/search typography, and
shortens crowded single-line hints. The [source audit](../artifacts/input-typography-audit/source-audit.json)
records 597 editable input declarations, 14 initially overlong single-line
literal hints and no remaining single-line literal hint over 30 characters or
positive input-specific tracking override. High-frequency invitation, staff,
learner and related setup fields received example text. Some contextual and
prepopulated inputs retain their labels without example text.

Four public account flows were rendered at 320×568 and 393×852 before and after.
See the [sign-in](../artifacts/input-typography-audit/after/login-393.png),
[invitation](../artifacts/input-typography-audit/after/join-393.png), and actual
hosted [staff creation](../artifacts/input-typography-audit/after/add-staff.png)
images. Five authenticated synthetic screens and the PIN screen were also
captured before and after. The after receipt records zero horizontal placeholder
clipping among visible inspected inputs; one zero-width hidden search control
was excluded from the visual claim. All 2,483 sales mobile tests passed, with
17 targeted learner/name checks after the final examples. The customer CI
passed 626 fast backend, 37 additional backend, 369 isolated PostgreSQL, 2,469
mobile and 45 release guard tests. The [sales promotion](../artifacts/input-typography-audit/sales-promotion.json)
and [customer release](../artifacts/input-typography-audit/customer-deployment/release.json)
were verified. The [public customer sign-in screenshot](../artifacts/input-typography-audit/customer-live-login.png)
confirms the concise email and password hints on the exact deployed web release.
The [iPhone installation receipt](../artifacts/input-typography-audit/iphone55-install-receipt.json)
records the signed in-place upgrade from build 54 to 55 and successful launch.
A repeat screenshot of the physical native input itself was unavailable.

The separate administrator entry report was traced to the persistent
`whole_campus` guidance preference. [Before verification](../artifacts/admin-entry-fix/before-auth-receipt.json)
confirmed all three demo owners were already ready yet received the same
`/more/setup/whole-campus` authentication continuation. Auth profiles now omit
that redirect using the existing nullable field, which also fixes installed
build 55. Current entry routing ignores the optional guide even if a stale
client receives its earlier metadata. The ordinary Setup link and explicit
workspace guidance remain available. Required new institution entry and other
vetted workflow continuations retain their owning checks.

The [local regression receipt](../artifacts/admin-entry-fix/local-receipt.json)
records 16 mobile routing/first-setup tests, 29 isolated backend tests including
an actual published campus, and one explicitly skipped Simulation-target case.
The separately reviewed conformance receipts verify revision 708. Candidate
[native sign-ins](../artifacts/admin-entry-fix/after-candidate-native-receipt.json)
and [public cookie sign-ins](../artifacts/admin-entry-fix/after-auth-receipt.json)
confirmed all three demo administrators are ready, receive no authentication
setup redirect, and sign out successfully. The [rendered browser receipt](../artifacts/admin-entry-fix/after-browser-receipt.json)
confirms each owner lands on `/today` after the ordinary PIN entry and signs out.
The screenshots show the correct campus shell and selected Today tab during
initial loading.
The earlier WebKit navigation wait was inconclusive and is retained separately.
The [sales promotion](../artifacts/admin-entry-fix/sales-promotion.json)
serves release `6c5fab65b00c79f3c42179d30167367fc3887789`. No guidance or
published layout records were changed. Local port 8082 and its API are healthy
with the updated code. The [customer release receipt](../artifacts/admin-entry-fix/customer-deployment/release.json)
confirms deployment of `6282f2ccf646f61addac67ee7ab5438d0f3b310f` with 100%
traffic on the exact revision. Its [CI verification](../artifacts/admin-entry-fix/customer-deployment/ci-summary.json)
passed 626 fast backend, 37 additional backend, 369 isolated PostgreSQL,
2,470 mobile and 45 release guard tests, including the current entry routing
regression. The [public customer smoke](../artifacts/admin-entry-fix/customer-public-assets.json)
passed. The owner's personal production account was not used in testing, and
there were no synthetic writes to customer production. The existing iPhone
build 55 uses the corrected server profile on its next sign-in.

## Web home-screen artwork and sales PIN recovery

On 20 December 2026 the active Expo web document linked a missing favicon and
omitted the supplied touch icon and install manifest. The public endpoints for
these assets returned 404. The active web bundle now packages the approved
180, 192 and 512 pixel artwork, root fallback touch icon, favicon and standalone
manifest. The [local receipt](../artifacts/web-install-and-sales-pin/local-receipt.json)
records the production web export, local preview HTTP checks, 107 focused mobile
tests, nine backend branding/static-asset tests, typecheck and conformance.

The reported PIN failure reached the CSRF bootstrap endpoint, but the service
received no PIN POST. A fresh iPhone-sized WebKit session unlocked all three
slots. Missing-cookie recovery now refreshes the CSRF bootstrap once before
retrying the pre-dispatch refusal. The [isolated browser receipt](../artifacts/web-install-and-sales-pin/blocked-cookie-receipt.json)
confirms that persistent cookie refusal shows an actionable message with zero
PIN submissions. The PIN security checks and backend attempt limits are unchanged.
The affected physical browser's cookie settings were unavailable for verification.

The dedicated sales release [passed candidate checks](../artifacts/web-install-and-sales-pin/sales-candidate-checks.json)
and [was promoted](../artifacts/web-install-and-sales-pin/sales-promotion.json)
to all traffic on `10d2bbe76893138d537356923a3bc9324878093d`. Public asset reads
matched the approved PNG bytes and the [live WebKit PIN check](../artifacts/web-install-and-sales-pin/sales-public-webkit.log)
confirmed the three demo choices. A subsequent [three-demo WebKit receipt](../artifacts/web-install-and-sales-pin/sales-three-demo-webkit.json)
confirmed each director/principal sign-in through the ordinary PIN selection,
authenticated session/profile and logout. The initial browser navigation wait
was inconclusive; this receipt covers authentication and sign-out.

The [customer release](../artifacts/web-install-and-sales-pin/customer-deployment/release.json)
passed [CI](https://github.com/EduveraIITA/Eduvera/actions/runs/50619080004),
including 626 fast backend, 37 additional backend, 369 PostgreSQL, 2,468 mobile
and 45 release guard tests. The [public asset receipt](../artifacts/web-install-and-sales-pin/customer-public-assets.json)
confirms the exact deployed release `eb948b491cdeaf24f92ec33011711330965d7552`,
healthy readiness, the actual home-screen icon and manifest metadata, and all
five PNG URLs matching the packaged artwork. This web release needs no native
app installation. The Add to Home Screen sheet on the affected physical phone
was unavailable for repeat verification.

## College role workflow completion

The 20 December 2026 follow-up adds genuine higher-education Finance delegation,
adult invoice entitlements and instalment decisions; thirteen Indian college
policy suggestions with versioned publication and learner acknowledgements;
native course announcements and exact person-addressed receipts; and restricted
adult wellbeing intake linked to existing learner identities. The original school,
guardian and child safeguarding workflows are retained. Acknowledgement Work
items now explicitly carry their current action state, and authorized operational
fee routes appear in the mobile beta application.

The isolated engineering donor was restored with its original three campuses
and canonical identities. Migrations 382–384 applied without inserting a legacy
student record. The retained school/coaching backup also migrated, preserving its
two institutions and 360 legacy students. The original failed Work check and
fee route pause are retained in the [regression evidence](../artifacts/sales-demo-institute/college-completion/regressions/local-before-policy-fix.json)
and [browser withdrawal evidence](../artifacts/sales-demo-institute/college-completion/local/college-browser-fees-paused-before.json).
The [local workflow receipt](../artifacts/sales-demo-institute/college-completion/local/college-role-receipt.json)
records sixteen passed stages across eleven named roles, including actual independent
authority adoption, explicit invoice access, payment-plan approval and pending examples,
member policy publication and acknowledgement, course notices and restricted care
with denied unrelated-person reads. The [retained role regression](../artifacts/sales-demo-institute/college-completion/local-retained/native-receipt.json)
records 41/41 exact signed-in accounts. The [release preparation](../artifacts/sales-demo-institute/college-completion/release-preflight/receipt.json)
and [Finance/Governance regression results](../artifacts/college-governance-finance/check-summary.json)
retain the test details including skipped Simulation-specific targets and the fixture
corrections. Backend fast tests passed 626/626, mobile tests passed 2480/2480 and
release guard tests passed 17/17. The [rendered browser acceptance](../artifacts/sales-demo-institute/college-completion/local/college-browser-receipt.json)
passed ten checks at 393×852 with four successful logout responses, no API or page
errors, no unexpected requests and no horizontal overflow. See the
[own fee ledger](../artifacts/sales-demo-institute/college-completion/local/student-own-fee-ledger.png),
[approved instalments](../artifacts/sales-demo-institute/college-completion/local/student-approved-payment-plan.png),
[acknowledged policy](../artifacts/sales-demo-institute/college-completion/local/jk-policy-acknowledged.png),
[course audience](../artifacts/sales-demo-institute/college-completion/local/jk-teacher-course-audience-picker.png)
and [authorized confidential record](../artifacts/sales-demo-institute/college-completion/local/counsellor-protected-wellbeing-case.png).
The [earlier browser receipt](../artifacts/sales-demo-institute/college-completion/local/college-browser-fees-policy-notice-verified.json)
retains the actual acknowledgement clicks and Work removal; the final pass
confirmed those persisted outcomes and the accessible course selection.
The first two candidate releases were [withdrawn before deployment](../artifacts/sales-demo-institute/college-completion/release-preflight/withdrawn-releases.json)
to correct the fee route pause and course checkbox accessibility. Migration of the
dedicated sales database preserved all three institutions and the 1,156 engineering
people, and the normal local preview at port 8082 was restarted with the new schema.

The [hosted candidate](../artifacts/sales-demo-institute/college-completion/candidate-college/college-role-receipt.json)
passed all sixteen stages through ordinary authenticated APIs with eleven exact role
identities. The credential admission rate limit refused the first unpaced tour;
the final tour respected that limit without relaxing security. The
[PIN receipt](../artifacts/sales-demo-institute/college-completion/candidate/native-receipt.json)
passed all seventeen engineering showcase accounts and both retained coaching/school
owner selections. The [record readback](../artifacts/sales-demo-institute/college-completion/deployment/fictional-records-after.json)
confirms six adult invoice entitlements, three instalment proposals (one approved),
four published college policies, three native course notices with 90 canonical learner
recipients and three protected adult-person cases. It also confirms no engineering
legacy student records and 360 retained school-style students.
The [promotion receipt](../artifacts/sales-demo-institute/college-completion/deployment/promotion.json)
binds immutable image and release `2c8e03db9cbb86488bc0bf6ba7b6190ab89b5d9b`
to 100% sales traffic. The [post-promotion role readback](../artifacts/sales-demo-institute/college-completion/live/college-public-receipt.json)
passed 40 requests across five exact signed-in roles and verified each logout.
The [hosted browser smoke](../artifacts/sales-demo-institute/college-completion/live/college-hosted-browser-receipt.json)
verified the PIN demo chooser, own ledger and approved schedule, acknowledged
college safety policy and protected adult wellbeing detail in five rendered
screens with two clean logouts. No domain records were written during either
post-promotion smoke.

The customer release `035c770574dab1435fa8acd467ab25c4fd5cdb7d` also passed
[CI verification and deployment](https://github.com/EduveraIITA/Eduvera/actions/runs/50612868919).
The [CI verification summary](../artifacts/sales-demo-institute/college-completion/customer-deployment/verification-summary.json)
records 626 fast backend tests, 37 additional backend tests, all 369 isolated
PostgreSQL cases with zero skips, 2,467 mobile tests and 45 release guards.
The [release receipt](../artifacts/sales-demo-institute/college-completion/customer-deployment/release.json)
records the migration execution, candidate smoke and public smoke. The
[public health receipt](../artifacts/sales-demo-institute/college-completion/customer-deployment/public-health.json)
confirms 100% traffic on the exact customer revision. The [anonymous browser receipt](../artifacts/sales-demo-institute/college-completion/customer-public/customer-public-browser-receipt.json)
confirms login and navigation to the separate sales PIN screen at 393×852 with no
horizontal overflow, API errors, page errors, credentials entered or writes.
Customer records were untouched during browser acceptance. The local and hosted
browser checks exercise the shared mobile application. The subsequent
[iPhone build 54 installation receipt](../artifacts/sales-demo-institute/college-completion/iphone54/install-receipt.json)
confirms a signed in-place update from build 53 with both hosted origins and
the latest native college workflow UI. CoreDevice confirmed the installed build
and successfully launched the app after the owner unlocked the device. No
physical-device workflow tour was performed.

## Sales demonstration fixture: Nirvaan Grove School

The 19 December 2026 fictional school is a Pune day school with ten sections in
grades 6–10, 240 students, 240 linked guardians, 24 active staff, eight subjects
and eight exact synthetic login accounts. The principal, vice principal, teacher,
student, guardian, operations manager, reception and counsellor have distinct
membership and authority. See the [foundation receipt](../artifacts/sales-demo-school/foundation-receipt.json)
and [identity and role checks](../artifacts/sales-demo-school/role-verification.json).
The existing coaching demo remained active at the school release. The
[engineering fixture](#sales-demonstration-fixture-meridian-institute-of-engineering--technology)
was subsequently provisioned. Actual school accreditation, regulation compliance,
people and fees are fictional.

### Connected records and workflows

- [Academic receipts](../artifacts/sales-demo-school/academics-receipt.json) and
  [current attendance](../artifacts/sales-demo-school/current-attendance-receipt.json)
  record ten recurring timetables with 340 weekly periods, 2,856 historical and
  current attendance marks, 20 published assessments and 480 results, ten upcoming
  tests, ten completed physical exams, 22 assignments, and 240 published report
  cards. Attendance and assignment histories include realistic incomplete states.
- [Operational records](../artifacts/sales-demo-school/operations-receipt.json)
  include five repairs in different lifecycle stages, four resource loans, three
  visits, 20 guardian pickup authorities and 40 departure plans, three student
  leaves, four important dates, two events, four notices, two campus conversations,
  two restricted care cases, two policies, a five-node organization and a weekly
  cafeteria menu. This original fixture snapshot predated staff leave delegation.
  The [hosted verification](#today-live-campus-and-staff-leave-verification) now
  confirms its approved and pending leave workflow. Residential housing is
  irrelevant to this day school.
- [Finance receipt](../artifacts/sales-demo-school/finance-receipt.json) records
  241 INR invoices (168 paid, 25 partly paid, 48 unpaid), synthetic offline
  receipts and family-scoped reads. No payment provider is enabled.
  [Agenda receipt](../artifacts/sales-demo-school/agenda-receipt.json) records
  23 occurrences, including meetings, examination activity and daily school life.
- [Published campus version 5](../artifacts/sales-demo-school/layout-receipt.json)
  has 809 editable scene elements, all 36 canonical places, 24 mapped interiors,
  127 exactly linked individually tracked assets and 160 holdings representing
  1,511 units across 19 types. Campus buildings, floors, classrooms, labs, library,
  administrative rooms, dining, sports grounds, landscape and walking routes
  connect to the ordinary facility and inventory records. The 36 walking paths
  and six connectors support directions from the gate to all other mapped places,
  with a fictional lift and step-free route. This is a designed fictional layout.
  [Version 5 scene](../artifacts/sales-demo-school/virtual-campus-layout.json),
  [previous local screen tour](../artifacts/sales-demo-school/local/campus-browser-receipt.json)
  and [local role screens](../artifacts/sales-demo-school/local/workspace-browser-receipt.json)
  retain earlier visual evidence. The local layout screenshots predate version 5.

### Controlled provisioning and isolation

The fixture entry points in `backend/scripts/sales-demo-school/` use ordinary
owning APIs and a strictly named disposable loopback sales-test database. The
private state directory contains the supplied shared password, exact fixture
identities and keys, external to source. The disposable compiled fixture clock
creates dated history through current domain APIs. Run `run.ts foundation`,
`run.ts academics`, `run.ts operations`, the finance, agenda and layout phases,
`run.ts verify` and `settle.ts` using the isolated test environment. The final
[ordinary worker receipt](../artifacts/sales-demo-school/ordinary-worker-receipt.json)
records 5,954 published events, no pending/dead letters, 93 notifications and
revocation of 97 fixture sessions. A private settled archive is identified by the
[baseline hash receipt](../artifacts/sales-demo-school/settled-school-baseline-receipt.json).

The reviewed additive transfer rehearsed from a school-only donor against a
copy of the separate coaching sales store, retaining exact source and target
institution identities. The [final rehearsal](../artifacts/sales-demo-school/append-final-rehearsal-receipt.json)
and [hosted transaction](../artifacts/sales-demo-school/hosted-append-receipt.json)
record 202,194 transferred school rows across 184 tables, 450 existing target
business table hashes unchanged, 24 shared registry identifiers resolved by exact
contract contents, and 12 sequence advancements. Foreign keys and SQL row
constraints remained active. Forty specific historical-replay/derived-write
triggers were temporarily suspended inside the atomic snapshot transfer, then
restored. Source checks retained all 5,954 published events, including donor
Asia/Kolkata time and destination UTC. [Ordinary merged-runtime checks](../artifacts/sales-demo-school/append-utc-role-proof.json)
passed all 16 school and coaching role logins, and the [UTC dining check](../artifacts/sales-demo-school/append-utc-dining-proof.json)
verified the normal revision and idempotency behavior. The hosted transfer used
only the existing approved fictional database on `thatcampus-sales-demo-db`.

### Release and acceptance

The [first hosted native receipt](../artifacts/sales-demo-school/hosted-native-initial-failure.json)
exposed a principal Insights timeout and an incorrect assessment selection in
the teacher probe. The first zero-traffic candidate encountered a connection
exhaustion during revision overlap. The [connection receipt](../artifacts/sales-demo-school/dedicated-rollout-connection-receipt.json)
records a dedicated runtime role limit change from 12 to 20 within the existing
100-connection sales instance, with no customer or instance capacity change.
The correct teacher assignment was subsequently verified. The [hosted write receipt](../artifacts/sales-demo-school/hosted-write-receipt.json)
records a teacher repair report, an idempotent retry, operations acceptance and
completion, and teacher verification/closure using ordinary roles and APIs.

The generic Insights repository query now materializes the authorized window
of attendance records once. [Exact equivalence](../artifacts/sales-demo-school/insights-attendance-equivalence.log)
verified 2,880 observations with zero differences in either direction. The
[before plan](../artifacts/sales-demo-school/insights-attendance-explain.log)
and [after plan](../artifacts/sales-demo-school/insights-attendance-materialized-explain.log)
measure 24.177 s and 0.367 s for the attendance SQL. The
[merged service check](../artifacts/sales-demo-school/insights-service-after.log)
measured 0.502 s for the complete school report. All
[14 focused tests](../artifacts/sales-demo-school/insights-tests.log),
[backend typecheck](../artifacts/sales-demo-school/insights-release-typecheck.log)
and [conformance revision 692](../artifacts/sales-demo-school/insights-conformance-check.log)
passed. The [Cloud Build receipt](../artifacts/sales-demo-school/insights-cloud-build-receipt.json)
identifies source `36addae47396b0bab157b3b9c90d97f3a8b1371c` and immutable image.
The [corrected candidate](../artifacts/sales-demo-school/corrected-candidate-native-receipt.json)
passed actual owner and teacher native reads and successful exact PIN selection
for both fictional institutions, and [web artifact smoke](../artifacts/sales-demo-school/corrected-candidate-smoke.json)
passed before promotion. The [current dedicated deployment receipt](../artifacts/sales-demo-school/school-final-deployment-receipt.json)
records 100% traffic on `thatcampus-sales-demo-school-36addae47396`, readiness,
the two eight-account slots, and unchanged healthy customer release at app2.
No schema migration was required. The [public native receipt](../artifacts/sales-demo-school/hosted-native-final-receipt.json)
confirms all eight exact school role sessions and 38 domain reads, including
expected cross-tenant and unrelated learner denials, with Insights in 1.292 s.
The [local preview check](../artifacts/sales-demo-school/insights-preview-health.json)
confirms port 8082 remains an isolated ordinary customer preview with PIN disabled.
The previously installed iPhone build 51 already consumes the server-side slot
catalogue. This release has no native-source changes or fresh hardware acceptance.

The [public browser role receipt](../artifacts/sales-demo-school/live/workspace-browser-receipt.json)
verified principal, teacher, parent and student via the PIN chooser on the actual
production sales origin. The [current campus browser receipt](../artifacts/sales-demo-school/live/campus-browser-receipt.json)
verified version 5, exact places and assets, all mapped floors, linked inventory,
the repair entry and the step-free route from the gate to the computer lab.
The 44 captured public mobile/desktop images include the [school account chooser](../artifacts/sales-demo-school/live/workspace-owner-school-accounts.png),
[principal Today](../artifacts/sales-demo-school/live/workspace-owner-today-mobile.png),
[campus overview](../artifacts/sales-demo-school/live/campus-desktop-fullscreen.png)
and [step-free directions](../artifacts/sales-demo-school/live/campus-desktop-step-free-directions.png).
The public sessions logged out successfully with no unexpected origin, mutation,
API or JavaScript error, or horizontal overflow. At mobile floor-fit zoom the
renderer still abbreviates some class labels. The directions panel displays a
misleading generic parent-entrance message after changing to the first floor,
even though the exact lab route remains highlighted. These visual findings are
open UI polish items. The connected route and exact inventory links were verified. See the [visual audit](../artifacts/sales-demo-school/live/visual-audit.md).

## Sales demonstration fixture: Aaroh Learning Centre

A separate, writable coaching-centre demo uses its own Cloud Run service, dedicated PostgreSQL instance, database, SQL roles and file bucket. No real institution or customer data is copied. The
[fixture evidence](../artifacts/sales-demo-coaching/domain-counts.json) records one
Nagpur campus with 16 connected places, 12 active staff, 120 students in five
batches, 100 guardian relationships, eight verified accounts and 478 inventory
units across 84 holdings. [Academic results](../artifacts/sales-demo-coaching/academic-results-receipt.json)
and [operational commands](../artifacts/sales-demo-coaching/operations-receipt.json)
retain the exact connected domain results, including 60 weekly periods, four
weeks of 5,760 attendance marks, 120 published mock-test results and reports,
eight assignments, four loans, five repairs, three visits, two events, four
notices, two protected wellbeing cases and an organization of five nodes.
The coaching regulatory profile is configured. The current reviewed policy
catalogue has no applicable coaching-specific templates; no statutory
recognition or school policy applicability is invented.

The seed entry points in `backend/scripts/sales-demo-coaching/` use ordinary
owning APIs in an exclusively named local test database. Set a dedicated
loopback `DATABASE_URL` whose name matches `thatcampus_sales_demo_test_<digits>`,
migrate using the same test URL, and use a disposable compiled `dist` directory
under `thatcampus-visit-onboarding-build-*` in the temporary directory.
`SALES_DEMO_STATE_DIR` holds separate private keys, the supplied shared
password and receipt files. Run `run.ts foundation`, `run.ts academics`, and
`run.ts operations` through `node --import tsx` from `backend/`. The
`academic-results` phase resumes previously accepted assessment/report IDs
without repeating historical attendance. Run `run.ts verify`, then `settle.ts`
to exercise the ordinary event worker and revoke all fixture sessions before
snapshot. The fixture-only historical clock is confined to the disposable
seed process; deployed runtime uses current time. No credentials are in source.

The first hosted candidate exposed outbox/broker contention when starting
from 7,840 unprocessed historical events. Its [failed browser attempt](../artifacts/sales-demo-coaching/first-hosted-browser-receipt.json)
is retained. Access was restricted while the ordinary isolated local event
worker published all 7,840 events without dead letters and projected 60
notifications. The [settled baseline](../artifacts/sales-demo-coaching/settled-baseline.json)
retains its exact archive hash. The baseline archive and ACL SQL are private
in `gs://eduera-511111-thatcampus-sales-demo-baselines/coaching-20261218/`;
only the separate restore identity receives access. The restore job checks the
archive hash and an empty, exact candidate database and runs one transaction
with no retry. Never restore over a populated sales institution or any other
application database. The initial demo runtime binding was rotated and the
three old demo connections retired. The SQL runtime privilege probe confirmed
zero accessible application objects or writable schemas in the existing DT,
Simulation and ERP databases. The app2 serving SHA and readiness were checked
throughout. The source fix for the visit picker preserves selected exact
people beyond a 25-entry directory page, using bounded batches of the same
identity port. Ten ordinary visit tests and one gated Simulation skip,
backend typecheck, lint, conformance and the isolated demo image build passed.

The second shared-server restore exceeded its 900-second job timeout. The
[timeout receipt](../artifacts/sales-demo-coaching/cloud-restore-timeout.json)
is retained. A hash-verified, 25-batch SQL translation of the identical settled
archive was rehearsed locally, then committed in a single transaction on the
shared instance. That candidate still demonstrated pooled-client acquisition
failures in the owner workspace. An intermediate revision with targeted
statistics and slower background timers also encountered the reviewed shared
server's connection budget. Production readiness probes returned intermittent
500s during the shared-server restore and load-test, followed by successful
rechecks. No existing application release or business record was changed.

With explicit owner approval, the sales demo moved to the independent zonal
PostgreSQL 17 instance `thatcampus-sales-demo-db` in `asia-south1` (one dedicated
vCPU, 3.75 GiB memory, SSD storage, 100 connections, daily backups). The old
shared-server demo runtime login was disabled and its five remaining connections
were terminated. The [dedicated restore receipt](../artifacts/sales-demo-coaching/dedicated-cloud-restore-receipt.json)
records all 25 batches, exact archive hash, one transaction, source ACLs and
zero pending events. The fallback `restore-batched.mjs` accepts a hash-verified
plain INSERT dump (`pg_dump --inserts --rows-per-insert=250`) of a disposable
local restore of the settled archive. Use the dedicated SQL proxy on loopback
port 5448, an empty exact target and `SALES_DEMO_SQL_SHA256`; it refuses other
databases and validates the retained fixture counts before commit. A full
ANALYZE covered 455 tables. The
[dedicated inventory](../artifacts/sales-demo-coaching/dedicated-hosted-inventory.json)
matched every checked domain count, all 5,760 attendance states and the 478
inventory units, with 7,840 published events, zero dead letters, 60 notifications
and no inherited sessions. Runtime configuration uses its own SQL socket and
credential, pool 8 with a single service instance, and throttled inactive worker
polls. No common service capacity was raised.

The [live native command receipt](../artifacts/sales-demo-coaching/hosted-write-receipt.json)
verifies teacher and operations bearer sessions, reporting a repair, an exact
idempotent retry, Work visibility, acceptance, completion, reporter verification
and read-back in the closed state. The extra fictional repair belongs to the
demo tenant only. The immutable settled baseline retains its original five repairs.

Final hosted browser verification covered all eight real demo logins, 64
mobile-sized screens (393×852), 22 role-specific API reads, zero page/API errors
and zero unexpected external origins. Learner/guardian probes verified four
expected access refusals, including unrelated learner records and private care.
The [browser receipt](../artifacts/sales-demo-coaching/hosted-browser-receipt.json)
records each exact route and screenshot. The [role screenshots](../artifacts/sales-demo-coaching/hosted-role-screens.png)
show representative screens. After public invocation was enabled, a fresh
[public student login](../artifacts/sales-demo-coaching/public-login-receipt.json)
loaded its exact authenticated workspace in 1.464 seconds with no Cloud Run
invoker credential. The [deployment receipt](../artifacts/sales-demo-coaching/dedicated-deployment-receipt.json)
records the deployed image, revision, dedicated SQL socket, healthy demo/app2
readiness and rejection of anonymous workspace access. All operational and
academic fixture data remains writable using its ordinary domain controls.
Sales can use the separate demo URL in a browser. The original iPhone build 49
sent all credentials to app2, explaining the reported invalid demo login.
The [native API receipt](../artifacts/sales-demo-coaching/native-login-all-roles.json)
verifies every one of the eight demo identifiers through native bearer login,
exact workspace scope and logout. Build 50 adds the native, explicit ThatCampus /
Sales demo sign-in selector. The standard installed origin and the dedicated
HTTPS sales origin are the two compiled trusted choices. Selection is retained
in Keychain, and credentials, query state, pending sign-in work and MFA challenges
remain bound to their issuing server. Account proof links and registration,
recovery, Google and external invitation entry cannot dispatch through the sales
origin. Browser authentication still follows its own origin. The [209 focused
mobile tests](../artifacts/sales-demo-coaching/iphone50-focused-tests.log) and
[mobile typecheck](../artifacts/sales-demo-coaching/iphone50-typecheck.log) pass.
The [iPhone build 50 receipt](../artifacts/sales-demo-coaching/native-iphone50-receipt.json)
retains the exact installed build, signed bundle, compiled origins and launch
result on the paired iPhone 15. Physical login could not be inspected because
iPhone Mirroring reported the phone in use. External messaging/payment/inference
and Simulation are disabled on the demo service. A cosmetic batch-label spacing issue remains
visible on some existing academic screens; it does not affect cohort identity.

### Live coaching operations, 19 December 2026 (India time)

The director's installed build 50 was signed into the dedicated Aaroh demo and
operated via iPhone Mirroring. The [initial workspace readback](../artifacts/sales-demo-coaching/daily-operations-20261219-before.json)
recorded no assigned operational tasks. The [academic command receipt](../artifacts/sales-demo-coaching/daily-operations-20261219-academics.json)
records three published Saturday activities with real demo participants and
rooms: the 09:00 faculty huddle, 12:30 mock-test readiness review and 14:30
learner progress review. All appeared in the director's Today API projection.
The [repair commands](../artifacts/sales-demo-coaching/daily-operations-20261219-operations.json)
created a self-study room latch repair and a computer testing room network
socket repair using the director and assigned operations staff. The
[request receipt](../artifacts/sales-demo-coaching/daily-operations-20261219-requests.json)
records a teacher's published assignment, a learner's actual synthetic response
and the director's pending review, as well as a guardian's future leave request.

On the physical iPhone, the director verified and closed the completed latch
repair with a note and confirmed a fictional faculty interview visit for
11:10–12:00 in the Administration office. The visit remains upcoming with no
arrival recorded. Today displayed upcoming activities and the pending assignment
review. Work displayed one action required, one waiting repair assigned to
Rohan Mehta, and the completed repair. The assignment review was opened on
screen and left pending for the sales demonstration. The
[phone and live API readback](../artifacts/sales-demo-coaching/daily-operations-20261219-phone.json)
retains the exact visit, repair and workspace states, with the verification note
observed directly on the phone. These records are synthetic, created through
ordinary authenticated domain workflows on the isolated sales service.

A published [recurring morning check-in](../artifacts/sales-demo-coaching/daily-operations-20261219-recurring.json)
adds 24 actual scheduled occurrences at 09:00–09:15, Monday to Saturday from
21 December to 16 January. The director, academic coordinator and operations
manager meet in the Administration office. The complete paginated projection
verified every expected date, participant, room and time, and excluded the
27 December campus study break.

The guardian request remains pending but is absent from the director's global
Work because its decision scope is unavailable. Staff leave routing and policy
are also unavailable for this fixture. The director's admin-only membership
still limits teaching-period projection in the existing workspace adapter;
ordinary activity assignments provide the direct operational schedule. Four
temporary-session logout requests in the request receipt returned HTTP 400;
that receipt retains this limitation. The installed phone session was preserved.
These checks do not establish full physical-device acceptance of other domains.

### Published Aaroh virtual campus, 19 December 2026

The dedicated live sales demo now has a designed, editable outdoor campus and
both building interiors. The [saved scene document](../artifacts/sales-demo-coaching/virtual-campus-layout.json)
contains 360 elements, including a two-storey warm-stone teaching centre,
entrance, parking, greenery, garden seating, public-facing façade and furnished
floor plans. Dimensions, planting and equipment placement are an illustrative
fictional design. The drawing links all 16 existing places, including both
floors and 13 rooms, without creating duplicate places. All 73 active individual
holdings are mapped to exact fixtures in their originally recorded rooms or
floors. The 11 pooled holdings appear through existing room inventory with their
canonical quantities; the classroom furniture and reference shelves are editable
illustrations. The total inventory remains 84 holdings and 478 units.

The reusable `backend/scripts/sales-demo-coaching/campus-layout.mjs` generator
and `populate-hosted-campus.mjs` use current scoped ordinary APIs. The publisher
requires the exact dedicated demo URL, institution and campus, refuses an existing
scene, validates the exact place set and all individual holding links before the
revision-checked draft and publication, and retains its command keys and document.
The [publication receipt](../artifacts/sales-demo-coaching/virtual-campus-publication.json)
records 37 HTTP checks, publication version 2, all thirteen room inventory reads,
73 operational asset projections and member/anonymous access checks. It also
records exact session revocation. An ordinary student session can read the map
and linked asset states while administrative draft and inventory reads return 403.
The separate [facilities integration receipt](../artifacts/sales-demo-coaching/virtual-campus-facility-integration.json)
records a fictional report on Administration office Printer 001. The published
asset reads back `reported_fault`, `degraded`, one open structured report and an
exact authorized link to the repair. The first checker expected 201 but the
ordinary command returned 200; the original command ID was reconciled by readback
without another submission. The publication version remained 2.

The [hosted browser verification](../artifacts/sales-demo-coaching/virtual-campus-20261219-browser.json)
covered a 393×852 mobile viewport and 1280×800 desktop, Light and Dark appearance,
building selection, both floors, room inventory, actual linked resource status
and the prefilled facility report form. The browser sessions made no business
record changes. The [daylight campus](../artifacts/sales-demo-coaching/virtual-campus-20261219-desktop-fullscreen-overview.png),
[night campus](../artifacts/sales-demo-coaching/virtual-campus-20261219-desktop-dark-overview.png),
[ground floor](../artifacts/sales-demo-coaching/virtual-campus-20261219-desktop-ground-floor.png),
[first floor](../artifacts/sales-demo-coaching/virtual-campus-20261219-desktop-first-floor.png),
[mobile fit](../artifacts/sales-demo-coaching/virtual-campus-20261219-mobile-fit-overview.png)
and [mobile asset status](../artifacts/sales-demo-coaching/virtual-campus-20261219-mobile-resource-status.png)
show the actual published layout. The [degraded printer screenshot](../artifacts/sales-demo-coaching/virtual-campus-20261219-desktop-degraded-printer.png)
shows the real shared reduced-service status on the ground floor; clicking
Open repair reached the exact owning repair record. Nineteen screenshots were
retained across three isolated browser sessions. No JavaScript/API errors or horizontal overflow
were observed in the recorded browser tour. The portrait overview initially zooms
in on the building; the existing Fit map control shows the entire site. Physical
iPhone inspection could not be repeated because the phone was in use. Reviewed
walking directions are unavailable for this illustrative plan. This work added
demo records through the currently deployed app, with no application release or
inferred physical measurements.

## Pilot audit release and iPhone build

Release `b2a8d9e0abcdc5456f95faab75a2905075d511b6` passed CI and is serving
app2. The [release receipt](../artifacts/pilot-readiness-audit/deployment/digital-twin-release-50324137461-1/release.json)
records the candidate and public checks and the single successful migration
execution. Public `/releasez` and `/readyz` were rechecked after promotion.
Release build 49 was installed on the paired iPhone 15 and CoreDevice reported
a successful launch. On 18 December, iPhone Mirroring displayed the signed-in
campus and allowed navigation to Today, Work and Areas; these views rendered
without a visible error. Mirroring subsequently rejected further input, so the
remaining domain workflows and authenticated network requests were not verified
on the physical device. The browser and backend receipts describe synthetic tests
and do not establish full physical-device acceptance.

## Sales demo PIN entry, 19 December 2026

The initial selection contained one available Coaching centre and two Coming soon slots
(School and Engineering institute). The current school release is covered in
[the Nirvaan Grove School fixture](#sales-demonstration-fixture-nirvaan-grove-school). The [entry contract](blueprint/PROGRESSIVE_CAPABILITY_ONBOARDING.md#sales-demonstration-entry)
uses the dedicated sales service PIN, server catalogue and exact ordinary
account session. The PIN and short-lived grant are never shipped in client
source, persisted in browser storage, or logged. The managed backend gate
requires the actual dedicated service, public origin and database binding.
The existing server limiter shares attempts across the cookie and native paths.
At the owner’s direction, three consecutive incorrect PIN attempts cause a 15-minute
lockout enforced by a serialized durable counter, with no PIN comparison during
the lockout. The browser shows attempts remaining and the confirmed lockout time;
a successful PIN before the third failure resets the counter.

- [Backend auth regressions](../artifacts/sales-pin-login/backend-auth-regressions.log)
  passed 44 cases, including config isolation, wrong PIN, grant tampering/expiry,
  cross-role selection, membership and MFA changes, shared rate limits and actual
  ordinary cookie/native session issuance. Four further source checks were rerun.
- [Mobile tests](../artifacts/sales-pin-login/mobile-tests.log) passed 2,449 in the
  local source, with the PIN-focused mounted, contract and auth lifecycle checks.
  Final focused tests also verified the short role label and duplicate-label fix.
- The [isolated browser receipt](../artifacts/sales-pin-login/local/receipt.json)
  used the actual app and restored fictional demo database. It verified the wrong
  PIN rejection, the three catalogue choices and eight available coaching roles,
  and entered six exact role sessions without typing account credentials. The
  native transport passed exact account, scope and ordinary-session verification.
  [PIN screen](../artifacts/sales-pin-login/local/01-pin-mobile.png),
  [demo selection](../artifacts/sales-pin-login/local/02-demos-mobile.png),
  [account selection](../artifacts/sales-pin-login/local/03-accounts-mobile.png)
  and [desktop selection](../artifacts/sales-pin-login/local/03-accounts-desktop.png)
  were captured and inspected. No unexpected origin/mutation or horizontal overflow
  was observed in this acceptance run. An initial strict test locator exposed a
  duplicate Student role label, which was removed before the final flow pass.
- The [three-attempt lockout receipt](../artifacts/sales-pin-login/lockout/receipt.json)
  proves two wrong PINs return the remaining counts, the third returns 429
  with a 900-second retry window, and a correct PIN on the native transport
  remains blocked by the same client bucket. The [dark-mode lockout screen](../artifacts/sales-pin-login/lockout/locked-mobile-dark.png)
  shows the actual server-confirmed 15-minute lockout. The stricter security
  requirement superseded the first zero-traffic candidate before promotion.
  [Final backend regressions](../artifacts/sales-pin-login/backend-three-attempt-regressions.log)
  passed 47 tests, including simultaneous attempts, expiry, reset, shared web/native
  counters and validated managed ingress-address binding that ignores a supplied
  forwarding prefix. The service-wide attempt budget also applies.

### Dedicated release

The initial dedicated PIN release served source `cfde735653395745e69de997989d6d232c5233d2`
from Cloud Run revision `thatcampus-sales-demo-pin-cfde73565339` at 100% traffic.
The [final deployment receipt](../artifacts/sales-pin-login/final-deployment-receipt.json)
references the immutable [build](../artifacts/sales-pin-login/cloud-build-three-attempt-receipt.json),
[candidate](../artifacts/sales-pin-login/corrected-candidate-receipt.json) and
[public service](../artifacts/sales-pin-login/corrected-public-receipt.json) checks.
The [superseded candidate](../artifacts/sales-pin-login/superseded-candidate-receipt.json)
was never promoted. The ordinary customer app retained its prior release and the
sales database required no schema migration.

- [Live browser and native acceptance](../artifacts/sales-pin-login/live/receipt.json)
  confirmed the public app2 link, eight distinct coaching account choices and
  two disabled Coming soon choices. Director, Teacher and Parent each entered their
  exact ordinary sessions, loaded the workspace (200) and logged out (204).
  Native unlock, account selection, session and logout also passed. No unexpected
  origins, mutations, requests, page/API errors or horizontal overflow occurred.
  The [dark PIN](../artifacts/sales-pin-login/live/01-pin-mobile-dark.png),
  [campus selector](../artifacts/sales-pin-login/live/02-demos-mobile.png) and
  [account selector](../artifacts/sales-pin-login/live/03-accounts-mobile.png)
  were captured and inspected.
- The [isolated spoofed-prefix receipt](../artifacts/sales-pin-login/lockout/spoofed-prefix-receipt.json)
  proves two different supplied forwarding prefixes could not escape an existing
  lockout. The managed candidate also accepted a valid grant across changes to a
  supplied prefix. Attempts are counted by the validated ingress client address,
  so callers sharing an address share a lockout. No incorrect PIN attempts were made
  on the live sales service.
- The final release [mobile tests](../artifacts/sales-pin-login/secure-release-mobile-tests.log)
  passed all 2,449 cases. [Mobile typecheck](../artifacts/sales-pin-login/secure-release-mobile-typecheck.log),
  [backend typecheck](../artifacts/sales-pin-login/secure-release-backend-typecheck.log),
  [release build](../artifacts/sales-pin-login/secure-release-build.log),
  [iOS export](../artifacts/sales-pin-login/secure-ios-export.log) and
  [Android export](../artifacts/sales-pin-login/secure-android-export.log) passed.
  The [8082 preview health receipt](../artifacts/sales-pin-login/secure-preview-health.json)
  confirms the isolated local customer preview was restored with sales PIN disabled.
  Native bundles were exported. The subsequent [iPhone build 51 receipt](../artifacts/sales-pin-login/iphone51-install-receipt.json)
  confirms an in-place signed Release installation on the paired iPhone 15, replacing
  build 50. The compiled binary contains both trusted origins, the native PIN routes,
  the two selection screens and lockout handling. CoreDevice confirmed build 51 is
  installed; the locked phone denied its launch and the mirroring window was unavailable.
  Physical PIN sign-in remains unverified.

## Sales demo web sign-in, 19 December 2026

The ordinary anonymous sign-in page on `https://app2.thatcampus.com` now
shows ThatCampus and Sales demo with equal-sized controls. Sales demo opens the
fixed HTTPS login on the separate sales service using an ordinary browser link.
The link carries no credentials or continuation parameters, and browser cookie
and API origin binding remain unchanged. It is absent during recovery,
registration, MFA, authenticated entry and scoped account continuations. The
native selector retains the shared trusted origin definition in the sales-demo
branch.

The [candidate and release record](../artifacts/sales-demo-coaching/web-sales-entry-release.json)
retains 17 production and 19 native-enabled mounted auth tests, 2,433 production
mobile tests, 148 focused native/auth transport tests, the production typecheck,
verified web export and the reviewed platform conformance lock. The first CI
run failed the stale lock check; source and evidence-test fingerprints were
reviewed, the maintained conformance revision increased to 687 and six
conformance tests passed. Existing evidence blockers remain explicit.
[Candidate browser checks](../artifacts/sales-demo-coaching/web-sales-entry-candidate-browser.json)
used a local static export at the production origin with mocked anonymous reads,
then followed the actual link, signed into the dedicated demo, opened its populated
Today screen and signed out the temporary session. The
[release workflow](https://github.com/EduveraIITA/Eduvera/actions/runs/50369042565)
passed all verification and deployment steps. The
[immutable release receipt](../artifacts/sales-demo-coaching/web-sales-entry-deployment/release.json)
records candidate, single migration execution and public promotion of
`01c8879b818bb6bcbf8ca76d7e6003abf34ada38`. Both service readiness probes returned
200. The [real live browser check](../artifacts/sales-demo-coaching/web-sales-entry-live-browser.json)
confirmed the exact serving SHA, equal 44px-high controls, direct navigation to
the isolated login and blank fields on arrival. It made only anonymous reads.
[Public app2 login screenshot](../artifacts/sales-demo-coaching/web-sales-entry-live-app2.png)
and [sales login screenshot](../artifacts/sales-demo-coaching/web-sales-entry-live-demo-login.png)
retain the final rendered evidence. No customer login or business mutation was
performed by this verification.

## Ordinary app reliability and usability audit

The [audit receipt](../artifacts/pilot-readiness-audit/verification.json) records
109 baseline route observations across administrator (44), teacher (17),
restricted staff (9), learner (19) and guardian (20), including four deliberate
beta gates, and eight focused rechecks. Screenshots and contact sheets cover a
393×852 phone viewport and selected 1024×852 views. The isolated browser used
the production Expo export over HTTPS, actual compiled ordinary authenticated
APIs and synthetic records. The baseline recorded no JavaScript page errors,
horizontal overflow or external requests. Seventeen route views had controls
covered at their initial scroll position; two representative targets were
reachable after scrolling. Remaining target reachability is unverified.

Four reproduced issues were corrected: guardian leave authority resolves the
actual composite relationship row and rejects an unrelated child; empty-campus
Insights uses the institution teaching period while retaining an empty class
scope; past-deadline Work now counts as overdue regardless of priority; the
assigned class count uses singular wording. The follow-up shows both setup
views after loading, a zero-record Insights view, usable guardian leave form,
accurate teacher overdue count and singular class count. The 27 focused
compiled HTTP tests passed, including exact student/campus access and attendance
source regressions. Four ordinary account profile tests passed; the Simulation
case was excluded. Three stale test-fixture assumptions (founder staff, local
move-in date and profile relation counts) were corrected with current data and
retained authority and audit assertions. The initial broad backend run and
follow-up have separate receipts including their failures and gates. Mobile
2,431 tests, mobile/backend typechecks, compiled backend, required compatibility
lock and web export verification passed.

The [follow-up closure receipt](../artifacts/pilot-readiness-audit/closure-verification.json)
records the implementation and rechecks against the same isolated ordinary
application. Migration 381 expands explicit learner audiences without altering
existing publication snapshots. Current learner scope, unrelated and revoked
access, guardian privacy, exact acknowledgement retry, Work and notification
visibility are covered through authenticated compiled HTTP. The existing editor
supports learner/class audiences using its reviewed publication flow. Empty
Reports, Departure, Dining and Policies use their existing navigable setup
surfaces; staff leave and messages explain missing readiness and offer the
appropriate current setup/recheck action. The resource import cycle was removed
by moving shared screen controls and all their callers to a neutral module.
Deadline labels are compact and the web scroll area has an explicit clip before
the navigation dock. The two follow-up browser tours recorded 36 route visits and 49 screenshots, including light/dark mobile views and a refreshed 8082 login. All 18 previously covered controls across 17 views were reachable after scrolling; the tours had zero JavaScript or HTTP errors. The teacher saved a learner-addressed draft, the learner acknowledged a published notice, and the setup CTAs opened their existing destinations. Final tests include 162 passing backend checks and 2,431 passing mobile checks, with one backend case skipped per the test's own gate. The old Cambridge-seeded notice suite requires a fixture absent from the isolated database; the new ordinary HTTP regression covers learner and guardian separation.

Native-device UI, exhaustive mutation paths, offline operation, external
notification/QR delivery, and large-volume performance remain unverified.
The isolated 8082 Metro preview was refreshed, with a healthy authenticated API proxy boundary and rendered sign-in. No production app was deployed. Assistant, Virtual Campus and Simulation
feature development were excluded; shared import and schema compatibility
changes preserve existing callers.

## International institution setup

### Regional presentation and coaching completion

The ordinary rendered coaching workflow now creates a non-credit group,
appoints its instructor and learner, publishes an open-ended weekly plan in
UTC, opens today's participant register, and submits and reloads one exact
present mark. The first UI test used the wrong accessible label for the
participant's Present control; the corrected locator exercised the same actual
button. Existing owner tests retain the prior mark across a dated successor.

The regional audit found a fixed Kolkata default on older campus creation
requests and on the class activity feed. Creation now uses the explicit clock,
then the saved parent or institution clock. The ordinary HTTP case verifies
London parent inheritance, independent UTC inheritance and retained older
campus edits. The class feed's publication and authority dates use the owning
institution clock, with a Honolulu late-evening regression preserving private
replies and notification scope. The approved format can be different from the
institution country. Reports, leave, Insights and Today render their dates,
number labels and agenda clocks using the approved format while retaining
source dates and times. Existing issued report details and INR accounting retain
their original domain rules.

A synthetic Australian school retained its corrected attendance and actual
Insights dates after switching the format to US English in the ordinary
browser at 320, 393 and 1,024 pixels. In the Android QA emulator, the current
Metro client signed in, selected English (United States) in the existing
Institution settings, saved it, and displayed the same Insights date in US
format. A subsequent restart exposed Today using its original fixed date label;
that was corrected and the current client rendered the US date without changing
the Australian country, Perth zone, class or student. The Android capture and
exact scoped database readback are retained. All 2,422 mobile tests, 16 focused
backend cases, type checks, backend build, standard compatibility revision 652,
three platform exports and web-export verification passed. The browser receipt
predates the final Today-only refinement; the final Today behavior was checked
in the Android runtime and mounted test. iOS runtime remains unavailable.
[Receipt, screenshots and logs](../artifacts/beta-polish-local/international-operations/regional-presentation-final/verification.json).

### Class-test operating period and dated roster

The class-test owner now checks the exact published teaching period's retained
instants and zone, including daily and recurring plans. A draft can still be
created before a timetable exists using the dated class clock. Publication
requires a matching future period, a reviewed clock and the local cycle date.
Older payloads without the optional reviewed clock retain their supported
path. The current class test detail previews the dated learner roster; opening
marking freezes that roster in the accepted clock. Calendar returns the same
clock and source date, even when viewing the next UTC day.

The ordinary browser teacher chose a Honolulu late-evening teaching period
while the institution operated on UTC and the device on London time. The
teacher sent a 22:15 draft on the local cycle end date, the administrator
reopened and edited it to 22:20, and the API scheduled and opened marking.
One learner was included; the learner enrolled on the next UTC date was
excluded. The compiled HTTP cases also refuse a wrong clock, excess duration,
unrelated staff access, unauthorized scheduling and an institution teaching
closure on the exact local date. The accepted clock
survived a subsequent campus zone change. Screenshots at 320, 393 and 1,024
pixels were inspected, including the review action and draft editor. Ten
backend and 2,423 mobile tests, both type checks, the backend build, the
standard compatibility revision 656, three exports and web verification
passed. [Receipt and captures](../artifacts/beta-polish-local/international-operations/class-test-clock/verification.json).

### Company geography and Gate visit formats

Company-managed creation now collects country and named operating time zone
through the shared geography controls. Migration 378 adds nullable initial
country metadata without changing historical institution records. The confirmed
administrator settings profile takes precedence. Only the known India
directory source supplies the legacy omitted clock. Foreign and unknown
provisioning starts with a neutral governance profile. A known foreign company
origin prevents new INR charges, including when the administrator subsequently
clears the country. Existing accepted charges and receipt paths keep their
currency and settlement rules.

An Australian institution was created through the actual Company console,
with no operator campus membership. Its first administrator accepted the
invitation, read the Australian format, and opened the first campus form
with the saved Perth clock and country. Repeated creation of a similarly
named test institution exposed a real disabled duplicate-review action:
the explicit server refusal had been classified as an uncertain write. The
current browser reviews the exact matching tenant, acknowledges the conflict
and creates the new institution. Unknown conflict outcomes remain locked.

Gate visit detail, sharing, history and registration use approved formats
while retaining the exact scheduled site clock. The ordinary manager browser
exposed that previously projected destinations omitted the campus ID. The
manager projection now includes the owning campus reference; shared and
registered visitor reads retain their minimized scope. A Honolulu visit
was arranged by switching to and from Kathmandu, recorded exact instants,
and reopened using the site's British format on a US-region London device.
The native browser's date/time editing widgets retain platform formatting;
the review and saved detail use the approved locale.

[Receipt and captures](../artifacts/beta-polish-local/international-operations/company-geography/verification.json).
The partial [source candidate disposition](../artifacts/beta-polish-local/international-operations/company-geography/source-map-disposition.json)
classifies the India-clock, locale and safety/payment matches. The subsequent
regional interval checkpoint closes the two previously open matches. Other
source-candidate rules and final acceptance reconciliation remain open.
Simulation remains deferred.

### Regional intervals and examination presentation

The exam summary, Exam day and schedule revision review now use the approved
venue format with institution fallback; the server supplies the existing
exam room’s campus ID. The residential outing interval uses the approved
institution format with its retained institution clock. Both dates and
transition offsets remain visible when a range crosses a date or offset change.
Printed publication dates retain their existing stable UTC release-date
convention. The current result screen can show the approved locale without
changing historical release facts.

An actual Kathmandu examination draft was opened on a US-region London
browser. Its first capture exposed the summary still displaying 1:30 PM while
Exam day showed 13:30. The corrected browser confirmed 13:30 and 13:30–14:30
respectively, with the exact saved 07:45 UTC instant. At 320, 393 and 1,024
pixels the arrangement editor had no horizontal overflow. The native browser
editing control maintains its platform formatting. Two backend tests and
2,428 mobile tests passed, both type checks, standard build and all three
exports passed, with production web validation. No new native runtime trial.
See [receipt and captures](../artifacts/beta-polish-local/international-operations/regional-intervals/verification.json).

### Class practice and attendance reminder scope

The class Diary/practice picker and publication previously accepted another
calendar’s same-year teaching period or grading window. Current progress and
learner visibility also used the institution’s civil date. A named-calendar
fixture now selects and admits only its teaching term. A primary placement in
Kiritimati moves the academic date and opens the exact learner enrollment while
staff authority dates keep their institution clock. Existing receipt, private
thread and access invariants remain covered by the ordinary owner tests and
compiled HTTP workflows.

An isolated worker fixture with the institution and teaching campus one civil
day apart reproduced two missed reminders. The daily scanner selects the exact
class calendar and campus-local date. The scheduled scanner uses the effective
period’s retained operating clock (legacy institution fallback where no clock
was retained), skips future lessons and targets the current eligible teacher.
Canonical attendance sources still suppress archival reminders. Both tests
verify one event after repeated scans. No Simulation runtime was exercised.
See [verification receipt](../artifacts/beta-polish-local/international-operations/practice-reminder-scope/verification.json).

### Staff leave and retained class-test calendar selection

The actual staff workspace previously hid an institution's approved policy once
an independent, later faculty year existed. Both policies and balances now
remain selectable, with their exact years. The institution teaching year is a
suggestion for new policies, never the authority for selecting existing policy
records. Staff select explicitly when several policy years are available;
class-role choices retain independent calendar records with duplicate labels
qualified. Existing policy date/entitlement and review rules continue.

The ordinary Events draft editor now refuses converting an ordinary event into
a new class test. An actual pre-cutover class-test draft was saved and published
in the compiled application against the Honolulu teaching period on the last
local calendar day. Its one dated learner was frozen in the legacy event roster,
and the next-date learner was excluded. The existing cancellation succeeded,
and the modern Assessments workflow continued with the exact date and clock.

The 25 compiled HTTP backend cases, 2,429 mobile tests, both type checks,
standard build and web/iOS/Android exports passed. A browser verified both
similarly named policies, explicit selection and the administrator's year picker.
The first capture exposed clipped balance wording and an unlabeled year chooser;
final captures reviewed at 320, 393 and 1,024 pixels correct those findings.
The browser also previews the retained Honolulu and Kathmandu lesson clocks;
a learner is refused access. No new native runtime trial. See
[verification receipt](../artifacts/beta-polish-local/international-operations/staff-years-legacy-class-test/verification.json).

### Academic Work operating dates and teacher assignments

An isolated ordinary owner fixture reproduced missing draft attention when the
institution and teaching campus were on different civil dates. Work now uses
the selected or dated planning campus, the next effective teaching day and
the retained lesson end instant. A campus closure excludes its lesson from the
next-day calculation, and an assigned active staff person without app login
is excluded from teacher gaps. The fixture checks the exact civil-date link,
urgent timetable draft, retained due instant and sibling-campus filtering.
The original test failed before the fix. The current focused suite passed all
116 tests, including six authenticated compiled Today and Work HTTP cases.
Backend typecheck and standard build passed. No mobile source changed or
Simulation runtime was exercised. See the [verification receipt](../artifacts/beta-polish-local/international-operations/academic-work-clocks/verification.json).

### Academic editor regional dates and assignment deadlines

The current academic year, recurring and daily planning, campus term dates,
important-date review, programme calendar change, learning membership and diary,
relationship timetable and report-window views use the approved presentation
at their existing scope. The temporal field passes a reviewed locale through
its native value display and browser input without changing civil values.
Mounted tests exercise US regional ordering in an important-date review,
learning membership and diary while retaining exact command and read inputs.

Assignment deadline entry previously used the device time while the service
returned the institution's zone. Both the editor and review now use the
service clock; an invalid or unresolved optional wall time cannot be saved as
an empty deadline. The actual teacher's browser selected New York 09:00 on
14 March 2027, refused 02:30 on that daylight-saving transition, and saved the
exact 13:00 UTC instant in a private draft with no cutoff. A Perth closure
used the approved US date ordering while retaining its original civil date
and other-campus teaching. Both browser reviews were inspected at 320, 393
and 1,024 pixels. All 2,430 mobile tests, mobile typecheck, three Expo exports,
production web validation and the standard backend build passed. No native
runtime or Simulation scenario was exercised. See the [verification receipt](../artifacts/beta-polish-local/international-operations/academic-editor-formats/verification.json).

### Teaching lesson and scheduled attendance operating clocks

An isolated cross-zone academic lesson reproduced a full-day offset when the
Teaching session owner converted a Honolulu period using the institution's
Kiritimati clock. A second reproduced failure shifted the QR opening window by
the same amount. The lesson owner now reads the accepted effective period
clock. Migration 379 retains that clock on newly materialized scheduled
registers. QR timing and canonical attendance import use the retained instants;
older rows retain their established fallback and imported null-clock source
fingerprints exclude the new optional field. A repeated import recovers the
same register. Existing active canonical occurrences are not rewritten.

The regression refuses reporting before the actual lesson start, accepts one
report after the start, recovers the exact retry and verifies learner readback.
A campus clock change preserves the lesson fingerprint, QR opening and
attendance occurrence. The migration applied once and its repeat applied zero.
Twenty-seven owner tests and 23 authenticated compiled HTTP tests passed.
Backend typecheck and standard build passed. The mobile source was unchanged.
The ordinary isolated verification did not exercise Simulation runtime. See the
[verification receipt](../artifacts/beta-polish-local/international-operations/teaching-attendance-clock/verification.json).

### Teaching feedback calendar eligibility

A synthetic learner starts enrollment on the actual class campus date while
its institution is still on the previous day. The original feedback pending
response was empty. Migration 380 supplies the same exact teaching-calendar
and class campus date eligibility to the feedback owner, guardian Work and
realtime authorization. A campus context change that moves the date before
that enrollment removes pending feedback and refuses submission. The audience
outbox and real student response were verified without weakening membership,
self-response or confidentiality rules.

The administrator's picker qualifies two identical class names from independent
calendars. The ordinary browser selected the intended class, published an
institution-clock deadline and opened the request as the eligible learner. The
initial phone-width capture showed a truncated calendar qualifier; final
captures from a fresh 320-pixel viewport and at 393 and 1,024 pixels show the
complete label. The first intermediate test lacked the real Finance read owner;
with that owner wired, all 123 focused backend cases passed. The migration
applied once, repeat applied zero, all 2,430 mobile tests, both type checks,
standard build and three Expo exports passed. Production web validation passed.
No Simulation runtime or native device trial was exercised. See the
[verification receipt](../artifacts/beta-polish-local/international-operations/teacher-feedback-clock/verification.json).
The [earlier source disposition](../artifacts/beta-polish-local/international-operations/teacher-feedback-clock/source-map-disposition.json) recorded the baseline clock candidate paths before the follow-up below.

### Named calendar class batches and campus-local academic availability

Bulk class creation now supports the named calendar selected in Academic
Structure. The exact reviewed request and result bind the calendar, and the
same grade, section and year can exist independently in the institution
calendar. A duplicate inside the selected calendar refuses the whole batch.
Legacy commands recover their original receipts. The client advertises the
named-calendar action only when the server supplies support.

Scheduled register Work uses the effective teaching appointment and retained
register clock where available, with the original institution fallback for
legacy registers. The completion cutoff and escalation use actual instants
and the effective campus attendance rule. The room conversion guard checks the
retained end instant and covers a campus civil date behind the institution.
Current learner relationships and enrolment validation use the class placement
clock. The isolated fixture checks the Honolulu register cutoff before and
after the threshold, the principal escalation, sibling-campus filtering,
room commitment expiry and learner class availability at local midnight.

All 35 tests in five focused backend suites passed, including 12 compiled
ordinary HTTP cases. The authenticated browser created two classes in the selected
named calendar despite a matching institution-calendar class, confirmed the exact
result, and returned to the same calendar. Captures at 320, 393 and 1,024 pixels
were visually reviewed. All 2,430 mobile tests, both type checks, the standard
backend build, three Expo exports and production web validation passed. The standard build compatibility
lock advanced to 672. No Simulation runtime or device installation was run.
See the [verification receipt](../artifacts/beta-polish-local/international-operations/named-class-matrix/verification.json). The [updated source disposition](../artifacts/beta-polish-local/international-operations/named-class-matrix/source-map-disposition.json) records this follow-up and remaining audit candidates.


### Academic attendance projections and regional operating presentation

Daily attendance accepted on the Kiritimati class date was missing from subject
totals while the institution in Honolulu was still on the previous date. The
actual daily participation effect and Analytics now use the same half-day
decision rule against the effective lesson end instant. The legacy no-checkout
allocation and original archived evidence remain intact. The same accepted
mark appears in guardian attendance, and an overlapping sibling calendar does
not create a second principal class row or an eligible report context.
Campus-filtered Insights and Analytics use the verified selected campus
reporting date; the institution-wide view retains its own date. Fees ageing
retains the institution's authority date.

The affected preference reads format People enrollment and group dates,
governance, dining, departure, staff, feedback and other calendar controls.
Campus Setup and the class placement editor use the reviewed room terminology.
An authenticated US-format enrollment view retained its civil date after
reload. Its narrow profile tabs were wrapping incorrectly before the local
width correction. The corrected screen was inspected at 320, 393 and 1,024
pixels in both appearances, including the campus room label.

The six-suite regression passed 41 tests, including 12 compiled ordinary HTTP
cases. Four additional distinct reminder, Work and Day Plan checks passed.
All 2,430 mobile tests, both type checks, standard backend build compatibility
revision 675, three Expo exports and web validation passed. No new native
runtime or Simulation scenario was run. The [receipt and captures](../artifacts/beta-polish-local/international-operations/academic-projection-final/verification.json)
and [source candidate disposition](../artifacts/beta-polish-local/international-operations/academic-projection-final/source-map-disposition.json)
record the exact scope and intermediate failures. The baseline source inventory
is classified. The subsequent [assignment and operational format receipt](../artifacts/beta-polish-local/international-operations/assignment-and-format-closure/verification.json)
records the class-campus assignment eligibility and frozen audience correction.
The 19 in-scope focused backend tests passed, including exact replay; one
Simulation-only test was skipped. The existing deadline and authority clock
retain their institution scope. Assigned-class overview reads approved
institution room, subject and period wording. Resources, Dining, Repairs and
Accommodation render approved regional date formats, including the retained
Dining service clock. The mounted Accommodation regression checks US format.
All 2,430 mobile tests, both type checks, standard build compatibility
revision 676, three exports and web validation passed. Three authenticated
browser flows passed at 320, 393 and 1,024 pixels; the displayed screenshots
were inspected. The initial browser harness and resident fixture failures
are retained separately. The final ordinary review below supersedes the earlier
assigned-class rendered acceptance gap. Simulation remains excluded.

### Current acceptance checkpoint, 18 December 2026

Simulation development, runtime scenarios and acceptance are deferred by the
owner for this round. Prior Simulation evidence remains historical. The
ordinary application build compatibility check remains in force.

The current compiled application passed 137 distinct focused backend tests
across the aggregate and corrected follow-up runs. The first catalogue suite
startup lacked its explicit compiled-root variable; its six cases passed on
retry. The follow-up also ran the 12-programme workload. Six browser journeys
passed against isolated synthetic data, covering fresh coaching and vocational
setup, calendar-year attendance and correction, returning mixed setup, staff
and learner presentation, dated coaching membership, and published online
workshops. The vocational test needed its display assertion updated for the
approved unpadded hour. Its saved scheduling zone and instants were checked.
Previous migration, cross-midnight and Android receipts retain their original
revision scope. The current iOS runtime is unavailable because `simctl` is
absent. The final ordinary review closes the rendered coaching register,
regional presentation and source-candidate audit. The [acceptance matrix, logs and
captures](../artifacts/beta-polish-local/international-operations/final-acceptance/acceptance-matrix.json)
identify each case and its evidence. The 8082 tester preview returned HTTP 200;
production and device installation were outside this checkpoint.


### Final ordinary international setup review

The [final review receipt](../artifacts/beta-polish-local/international-operations/final-ordinary-review/verification.json)
links the two synthetic acceptance rounds, all eight agreed cases, measured
interactions, screenshots and exact prior receipts. All 24 in-scope checklist
items have acceptance evidence. The source-map disposition distinguishes
resolved issues, retained legitimate rules, classified domain references and
deferred capabilities. File-level classifications do not claim exhaustive
independent branch coverage.

The assigned teacher now receives the dated primary campus only after the
existing class responsibility filter. The screen reads the matching campus
preferences, inherits institution wording when unplaced and rejects a
mismatched scoped response. The current browser observed the approved room,
subject and period terms, checked its selected date input locale, inspected
the exact two-person roster, reloaded, rejected another teacher's class read
and verified a placement change. The same fixture submitted real attendance
and a guardian read the linked learner's accepted mark after reload. The
unlinked learner read was hidden with 404.

Equipment lists and the editor now honor the item's campus regional format.
The actual UI showed Feb 29 and Aug 24 in US format and retained the original
ISO civil dates. No new schema change was required in the final slice.

The fresh US tutoring and Australian vocational founders each completed 18
observed browser actions through their first saved group and reload. The
scripted elapsed times were 9.5 and 10.6 seconds, including screenshot work.
The mixed founder created an actual class and programme after intentional
draft resumption, Back and exact retry; the full founder and returning sequence
recorded 48 control events in approximately 38 seconds. The school, coaching,
vocational, programme/campus and offline reviews explicitly identify API
fixture preparation and rendered operations. They verify actual stored rosters,
publication, dates, corrections and stable evidence. Repeated controls were
account changes, deliberate recovery and user-initiated resets; the offline
script recorded two exact sync attempts around deliberately lost acceptance.
These are synthetic observations, not human task completion measurements.

The final slice passed 21 focused backend tests, all 2,431 mobile tests,
both type checks, the ordinary backend build at compatibility revision 677,
three platform exports and web validation. Twelve ordinary browser test runs
passed, covering ten distinct scenarios and two measured reruns. The artifact
contains 225 screenshots including retained diagnostics; mobile and wide
captures in both appearances were inspected. No blocking horizontal overflow
or primary-action overlap was observed. Chromium may render native date inputs
according to browser/OS settings even though the approved locale is passed
as the control language; the application review and readback use the approved
regional format. Earlier platform and domain receipts retain their actual scope.

The iOS simulator is unavailable locally; prior bounded Android runtime and
current exports are retained. Synthetic acceptance is the engineering checkpoint.
Institutional pilot feedback, interface translation, production/store acceptance
and Simulation remain separate. No production deployment or iPhone installation
was performed for this goal.


Two authenticated localhost reviews used fictional workspaces and an independent
PostgreSQL 17 target on port 8083. Reviewers checked the 393 px dark layout, headings,
input alignment, action order and continuity after saves. The Gate review exercised
purpose-first entry, draft recovery after a fresh sign-in, skip, the missing-clock
explanation, the return from settings and an accepted Tokyo entry point. The academic
review exercised a mixed institution, programme and intake with a separate starting
stage, a rolling tutoring batch, a vocational workshop and a school class with a
calendar year. The London and Perth campuses used separate countries and operating
zones in one workspace. A 320 px light review checked the academic hub. No horizontal
overflow or unexpected API/browser errors were observed in the passing runs. The
review identified and corrected a route race after a successful
profile save, an incorrect Gate Back label and a review summary that pushed the
advanced academic action down the phone screen.
[Gate receipt](../artifacts/beta-polish-local/international-setup/gate-review.json) ·
[Academic receipt](../artifacts/beta-polish-local/international-setup/academic-review.json) ·
[Setup review screen](../artifacts/beta-polish-local/international-setup/academic-03-review.png) ·
[Saved intake](../artifacts/beta-polish-local/international-setup/academic-06-saved-intake.png) ·
[Second campus](../artifacts/beta-polish-local/international-setup/academic-10-second-country.png).

Nine isolated onboarding HTTP tests and sixteen Learning/People tests passed, including
replays, stale revisions, wrong scope, and a real selected-world intake and offering.
Eight topology and year validation checks passed, including a campus country and zone
change confined to one actual branch. A separate isolated HTTP Simulation exercised
missing-clock remediation in the run's Campus Setup and accepted Gate creation while
Live remained unchanged.
[Simulation Gate receipt](../artifacts/beta-polish-local/international-setup/simulation-gate.json).

All 2,382 mobile tests, backend and mobile type checks, backend compilation,
Simulation conformance revision 569 and Expo web, iOS and Android exports passed. The production
web-export verifier passed after excluding a local-only preview fixture link from the
export directory. These checks did not deploy, install or exercise physical devices.
The browser reviews used synthetic operators. No usability metric from actual
institution staff, translated product coverage, or global regulatory claim is recorded.

The first implementation follow-up replayed two failures on the original code.
UK profile review showed Module while the catalogue showed Subjects. A PATCH
renaming a London campus without a time-zone field changed the clock to Kolkata.
The campus regression now passes through HTTP, including stale revision refusal,
and in a real copy-on-write run where Live retains its original clock. The HTTP
suite also verifies that the unscoped year planner still refuses overlapping
dates without creating another period. Independent calendars remain open.

Current evidence includes 2,383 passing mobile tests, the mobile type check,
backend compilation, four isolated setup HTTP tests and the campus operations
test with separate Live and Simulation databases. Simulation conformance
revision 570 covers this slice. The mobile browser wording review uses a
fictional UK university at 393 × 852 on the isolated preview.
[Review receipt](../artifacts/beta-polish-local/international-operations/academic-review.json) ·
[Create module](../artifacts/beta-polish-local/international-operations/academic-03-create-module.png) ·
[Reloaded catalogue](../artifacts/beta-polish-local/international-operations/academic-04-reloaded-catalogue.png).

The course scheduling follow-up exercised distinct site clocks through the
compiled HTTP app. A Kathmandu course was rejected with the institution clock,
a changed clock required another review before publishing, and the accepted
occurrence kept its original instant through the later campus edit. A Honolulu
plan on the preceding local date conflicted with the published course at the
same instant. The draft stayed intact. A separate copy-on-write test changed the
campus zone only in one run, published a lab with the exact eligible learners
and confirmed the source and sibling clocks stayed unchanged.

Attendance role dates now use the institution's day across recording, opening
and queue reads. The register still displays its saved occurrence zone. A
PostgreSQL regression exercises the period when the institution permits an
appointed recorder and the Kiritimati occurrence clock has already crossed
midnight. Mounted form coverage exercises room switching, a refreshed campus
clock, remote scheduling and old-server fallback with unchanged wall times.
Tests passed across 2,383 mobile cases and 46 isolated backend cases in six
suites, including a separately run observation-history Simulation. Both type
checks, the backend build and Simulation conformance revision 571 verified this
slice. Native-device and complete multi-calendar acceptance remain separate.
[Course clock evidence](../artifacts/beta-polish-local/international-operations/course-clocks/).

Migration 353 applied to populated isolated PostgreSQL 17 data. A repeat run
applied no additional migration. The migration test verifies original term IDs,
revisions, year spelling and published references, scoped duplicate names and
cross-tenant refusal. Daily Plan now presents unresolved overlaps for review and
keeps its existing exact period once a plan exists.

The new real-database attendance case reproduced a wrong-period selection when a
parallel calendar had a newer period with the same name and year. It now verifies
the exact class roster, follows the dated lesson when a planning default differs,
and refuses an unresolved date-only choice before register creation. A selected
world changes the class’s planning term and submits the
existing register under its original term. The Live and sibling registers stay
draft. The catalogue regression also exercised duplicate class and term refusals
in a captured world after migration 353 changed those keys to partial indexes.
Simulation now preserves their logical names, so duplicate commands retain the
same typed refusal on retry.

The calendar checkpoint passed 92 tests in 13 focused backend suites, 15 tests
through the isolated compiled HTTP application and 2,383 mobile tests. Both type
checks, the backend build and Simulation conformance revision 575 passed.
[Calendar and attendance evidence](../artifacts/beta-polish-local/international-operations/calendar-identity/).

First Attendance setup was then exercised with a selected class, an identically
named period in the institution calendar and a newer intake period. It now writes
only the selected class’s teaching roster and schedule, uses the inherited
calendar for new classes, and returns the first selected weekday. The database
checks also cover duplicate-free resubmission and rejection before effects when
the period or date is unresolved. A real selected-world setup leaves the source
and sibling class schedules and rosters empty.

Three stale assertions were reproduced on the earlier checkpoints. The tests now
verify that the founder’s administrative work profile survives, that the explicit
class appointment already projects the correct responsibility, that reusing an
identity adds no membership or grant, and that the workspace includes Dining.
Current checks passed across 63 focused backend tests and 10 authenticated HTTP
tests, plus the backend build, type check and Simulation conformance revision 577.
The current mobile onboarding uses the ordinary Timetable activity route for
starting roll call. These results verify the class-based setup API and its
readiness projection. Rendered and native-device acceptance remain open.
[First Attendance evidence](../artifacts/beta-polish-local/international-operations/first-attendance-calendar/).

Class Assignment verification reproduced a picker that admitted a parallel
calendar and an intake period. The owning service now scopes the options,
draft save and fresh publication to the exact class teaching period. The
PostgreSQL checks select an alternate in-calendar period, verify its audience,
refuse publication after a calendar change and recover the accepted publication
and submission receipts after a later change. Ending the original enrolment
blocks new learner writes while preserving the submitted history. A selected
Simulation publishes its own in-scope assignment and keeps it absent from Live
and its sibling. The 24 backend tests, 2,383 mobile tests, both type checks,
backend compilation, Expo web export and conformance revision 579 passed.

An authenticated browser exercise used the actual Expo web export and compiled
API against isolated synthetic data. It checked widths of 320, 393, 768, 1024
and 1440 px, keyboard focus order, visible field labels, the required period
selection, and the scrolled review control above the narrow navigation. It
saved the draft, reviewed the selected period and published to two exact
learners. The rendered dark and light views had no horizontal overflow at the
checked control. Native-device and rendered Simulation checks remain open.
[Browser and database evidence](../artifacts/beta-polish-local/international-operations/assignment-calendar/).

Assessment and Report checks carried identically named terms through distinct
calendars. A wrong-calendar class and a grading period were refused for new
work. A class calendar change blocked a pending physical exam from freezing
candidates. Restoring the reviewed calendar let the exam schedule and open
marking with the exact candidate. The class report test published the expected
learner, replayed the original scheme receipt and corrected the report after the
class changed calendar. A different payload on the original key and a fresh
scheme using the old calendar were refused.
A selected copy-on-write run refused the competing period, froze four results
under the exact named calendar and left the source and sibling without the new
assessment.

The real Expo browser checked both forms at 320, 393 and 1024 px with a signed-in
synthetic administrator. The current calendar was readable in the control and
review, the scrolled actions cleared the dock, and the actual two draft writes
retained the selected class and period. The browser exercise covered draft
creation. Publication and correction used the isolated PostgreSQL suites.
All 29 backend tests across ten suites, 2,384 mobile tests, both type checks,
backend compilation, Expo web export and Simulation conformance revision 582
passed. A pre-existing course test also failed on the earlier checkpoint because
it expected an explicitly online activity to reject a valid alternate zone. The
updated test verifies that the online draft retains its supplied clock. The
course room HTTP test still rejects a clock that conflicts with the room campus.
Rendered Simulation and native-device acceptance remain open.
[Assessment and Report evidence](../artifacts/beta-polish-local/international-operations/assessment-report-calendars/).

An ordinary staff sign-in could read the approved presentation while the
administrative Campus Setup endpoint refused access. The HTTP regression
checks founder draft privacy, approved and reset wording after sign-in,
country fallback versus an explicit locale, foreign and anonymous requests,
and membership revocation. A separate authenticated external-repair journey
confirms assigned-work-only access still refuses the preference read. A selected-world service
test read the captured UK preference after Live switched to the Australian
preference. Revoking membership in that run denied its view while the sibling
retained the UK settings.

The authenticated Expo browser checked Academic Setup and the staff Assessment
form at 320, 393 and 1024 px. The founder's saved Module label appeared in both
places. The staff form reviewed the date in the approved US format with the
same stored UTC timing. It made no request for the topology details. The
class-teacher fixture initially had planning access from the assessment owner
and no discovery entry in Areas. The browser proof for personalised wording
continues with an existing examiner assignment. First-test discovery remains
open. The 14 isolated backend tests, 2,384 mobile tests, both type checks,
backend build, Expo web export and conformance revision 587 passed. Native
devices and rendered Simulation remain unverified for this preference change.
[Preference evidence](../artifacts/beta-polish-local/international-operations/member-presentation/).

The first-class-test follow-up reproduced an absent Assessments entry even
though the owning API returned an eligible class and subject for the teacher.
The current shared scope publishes the entry before the first assessment
assignment. The authenticated browser opened it from Areas, created a draft as
the teacher, and scheduled and opened marking as the administrator. The two
enrolled learners appeared when marking opened. At 320, 393 and 1024 px the
reviewed teacher screens fit their viewports. Ending the teaching appointment
removed the planner in the browser.

The isolated HTTP regression also keeps ordinary staff and unrelated subjects
out, refuses an appointment that begins after the institution's current day,
and preserves administrator scheduling authority. In the selected PostgreSQL
world a future appointment became eligible at the virtual day, allowed a
teacher draft, and stopped granting new planning access after it ended. The
new draft remained absent from Live and the sibling. The 72 backend and 2,384
mobile tests, both type checks, backend build, Expo web export and conformance
revision 589 passed. The Simulation evidence is at service level. A native
device and rendered Simulation were outside these checks.
[First class-test evidence](../artifacts/beta-polish-local/international-operations/first-class-test/).

Campus regional formatting exercised migration 354 on populated isolated
PostgreSQL 17, followed by a migration replay. The compiled HTTP suite verifies
active ordinary staff reads, cross-institution refusal, lost membership, invalid
formats, stale edits, older-client omission and reset. It confirms that a campus
format leaves the approved institution vocabulary and the operating zone intact.
An actual copy-on-write branch captured the campus format and changed it through
Campus Setup. Live and a sibling retained the original format. Both type checks,
the backend build, web export and Simulation conformance revision 590 passed.
All 2,385 mobile tests and all six targeted backend cases passed.
The local web review used the existing editor at 320, 393 and 1,024 px and verified
save, reload and reset. Rendering preference changes in the Teaching Schedule
summary, rendered Simulation and native device checks remain open.
[Campus regional format evidence](../artifacts/beta-polish-local/international-operations/campus-format/).

Migration 355 applied to the populated isolated database and a replay applied
no new migrations. The existing campus and programme owners verified exact
saved vocabulary, legacy omission, explicit reset and stale revisions. The
compiled programme journey checked that an enrolled learner sees terms from
the linked programme, that programme setup remains restricted, and that course
bindings and contact hours survive the terminology change. Two actual COW
suites changed campus or programme wording in one selected world and checked
the retained Live and sibling values. Nineteen targeted backend cases, those
two COW cases, 2,385 mobile tests, both type checks, backend and web builds and
conformance revision 591 passed. The isolated web review verified programme
save and reset, learner-visible terms, institution fallback and the campus
placement label at 320, 393 and 1,024 px. Rendered Simulation, native screens
and combined campus/programme conflict review are still open.
[Scoped vocabulary evidence](../artifacts/beta-polish-local/international-operations/scoped-vocabulary/).

The institution starter catalogue was exercised through compiled HTTP and the
existing first-setup screen. A founder reviewed British higher-education terms,
kept the saved vocabulary after switching their regional format, and explicitly
adopted the Australian suggestion later. A custom teaching-group term survived
both changes and an ordinary signed-in member read the approved snapshot.
The HTTP check rejected a mismatched ID and version and adoption in a draft.
It checked older-client writes and exact replay after a later adoption. The
copy-on-write check kept the accepted template in the captured world after a
different Live selection. Fifteen backend cases, the COW case, 2,386 mobile
tests, both type checks, backend and web builds and conformance revision 592
passed. The browser reviewed 320, 393 and 1,024 px layouts. This delivery uses
the existing setup JSON record and requires no schema migration. Native and
rendered Simulation reviews stay open.
[Starter catalogue evidence](../artifacts/beta-polish-local/international-operations/starter-catalogue/).

Activity Planning and Course Setup were checked against two calendars with
identically labelled teaching periods and a matching intake period. The class
draft review and receipt preserve the selected period ID. The course catalogue
shows both calendars and omits the intake period. The owning API refuses intake
periods for course binding. A PostgreSQL regression exercises the draft roster,
published roster, replay, and a class selected as a participant group. The
selected-world regression publishes an exact class roster while Live and a
sibling retain no corresponding plan. Thirty backend cases across four suites,
2,387 mobile tests, both type checks, backend and web builds and Simulation
conformance revision 594 passed. The local browser reviewed the activity and
course choosers and the saved draft at 320, 393 and 1,024 px. No schema migration
is required. Native-device and rendered Simulation checks remain open.
[Activity and course calendar evidence](../artifacts/beta-polish-local/international-operations/activity-teaching-periods/).

Enrolment, CSV upload and class promotion were exercised with distinct
teaching calendars that have identical period names. The browser checked that
changing periods clears the stale class selection, stages a CSV against the
chosen period and class, and promotes two learners using the exact reviewed
fingerprint. PostgreSQL integration covers wrong-calendar and intake-window
refusals, missing and stale promotion review, duplicate confirmation, dated
placements, class moves, historic assessment and report evidence and two real
copy-on-write runs. In the promotion run, the old placement remains current
before the destination starts and the new placement becomes current on its
start date. Live and the sibling retain their original records.

All 23 backend integration cases and 2,388 mobile tests passed. Both type
checks, the compiled backend, Expo web export and Simulation conformance
revision 595 passed. Browser captures at 320, 393 and 1,024 px showed no
horizontal overflow. This check used synthetic accounts in an isolated preview.
Native devices, rendered Simulation, full onboarding acceptance and deployment
remain open. No schema migration was required for this change.
[Enrolment and promotion evidence](../artifacts/beta-polish-local/international-operations/enrollment-promotion/verification.json).

Migration 356 added optional programme formatting to populated isolated
PostgreSQL 17 data. The second migration run applied no changes. Compiled
HTTP exercised revision checks, exact replay, omission by older clients,
explicit reset, learner access without catalogue access, and a Perth plan with
a campus format and conflicting programme vocabulary. The same course used
its programme format online with a Kathmandu schedule. The plan's saved clock
and dates remained unchanged by the format reset. A selected copy-on-write
branch saved a programme format and preserved the source and sibling values.

The browser saved and reset the preference as an administrator, verified it as an
enrolled learner, and inspected the combined course plan at 320, 393 and 1,024 px.
It also checked that the publication control clears the phone navigation after
scrolling. Thirty-six backend cases across four suites, 2,389 mobile tests, both
type checks, the backend build, Expo web export and conformance revision 596 passed.
Native devices, rendered Simulation and deployment remain open.
[Programme formatting evidence](../artifacts/beta-polish-local/international-operations/programme-format/verification.json).

Country validation passed against the full picker catalogue. Authenticated
compiled HTTP exercised rejected new country codes, retained legacy codes
through unrelated edits and an exact retry, and then corrected the country.
Gate setup left the generated campus country unset with its confirmed operating
zone intact. The selected copy-on-write branch refused an unknown campus
country before applying the valid update. Live and a sibling retained their
original records. The institution editor browser tour retained an unknown
code through a name edit and then selected New Zealand, with screenshots at
320, 393 and 1,024 px. Ten backend cases, 2,390 mobile tests, both type checks,
both builds and conformance revision 597 passed. Native and rendered
Simulation checks remain open.
[Country validation evidence](../artifacts/beta-polish-local/international-operations/country-validation/verification.json).

Recurring planning and Insights were exercised with overlapping calendars whose
classes and teaching periods share names. The compiled browser walkthrough saved
a draft with exact named-calendar IDs, checked that switching calendars clears the
previous class, and opened the named class in Attendance trends. Capture widths
were 320, 393 and 1,024 px. PostgreSQL verified teaching-target refusal for both
cross-calendar and intake periods, accepted the exact target, preserved historical
attendance after a transfer, and kept the main Insights comparison within its
reporting period. The selected copy-on-write run refused the named calendar's
overlapping appointment, then published the corrected hours. The source retained
its earlier schedule.

Migration 357 applied once and its repeat applied no changes. All 63 backend
tests across seven suites, 2,390 mobile tests, both type checks and builds, and
conformance revision 598 passed on the current source. The backend typecheck
included a corrected fixture type from the earlier country-validation slice.
Named-calendar aggregate selection, scoped authoring, rendered Simulation,
native devices and deployment remain open.
[Recurring planning and Insights evidence](../artifacts/beta-polish-local/international-operations/recurring-insights-calendars/verification.json).

Named calendar create and rename use the existing catalogue command and
receipt. Migration 358 applied once on populated isolated PostgreSQL and the
repeat applied no changes. The 12 backend cases cover exact replay after a
rename, durable duplicate refusal, stale revision and current-access checks.
A selected copy-on-write run created and renamed a calendar and recovered the
original receipt. The source and sibling retained neither the new calendar nor
its command. The browser opened Academic calendars from Terms, accepted both
commands, read back the renamed revision after reload, and returned to Terms.
The form and list were reviewed at phone and wide widths. All 2,391 mobile
tests, both type checks, the backend build, web, iOS and Android exports and
conformance revision 599 passed. Native runtime, rendered Simulation, scoped
period authoring and effective calendar assignments remain open.
[Named calendar evidence](../artifacts/beta-polish-local/international-operations/calendar-catalogue/verification.json).

The exact teaching-period picker in Insights was exercised with two named
calendars containing the same term name and dates. The compiled browser selected
both aggregates, opened a class in its chosen period, retained that selection after
reload and recovered when the default was ambiguous. Dark captures covered
320, 393 and 1,024 px, with a light mobile capture. PostgreSQL verified
separate attendance and published results, a past period with dated exits,
and refusal of future, intake and foreign periods. Compiled HTTP verified
appointment revocation. An isolated copy-on-write run exposed a branch-only
period to its appointed reader and left the source and sibling without it.
All 20 backend and 2,392 mobile tests, both type checks, the backend build, all
three Expo exports and conformance revision 600 passed. Native runtime and
rendered Simulation checks remain open.
[Insights teaching-period evidence](../artifacts/beta-polish-local/international-operations/insights-period-selection/verification.json).

Named-calendar authoring was tested from Academic Structure through the
existing catalogue receipts. The browser created a teaching period, an intake
period and a class, checked that its teaching-period selector excluded the
intake and other calendars, and retained the list scope after reload.
Screenshots cover 320, 393 and 1,024 px. The Save controls cleared the dock
after scrolling. Compiled HTTP created the calendar, period and class and
continued into first Attendance in that period. It refused campus timetable
dates for an intake period. PostgreSQL verified parallel dates, same-calendar
overlap and duplicate refusals, immutable scope and replay. The selected
copy-on-write run kept its named catalogue records and receipts separate from
the source and sibling. All 47 backend and 2,393 mobile tests, both type
checks, the backend build, three Expo exports and conformance revision 601
passed. Native runtime and rendered Simulation checks remain open.
[Named period and class evidence](../artifacts/beta-polish-local/international-operations/named-period-authoring/verification.json).

Named academic year preparation was verified with two calendars, two different
source timetables and a non-teaching source candidate. The new first term used
the later source timetable chosen by ID. An unmapped term had no draft.
PostgreSQL confirmed same-calendar conflict, parallel-calendar dates, refusal of
cross-calendar and intake sources, exact replay and no copied enrollment.
The selected Simulation world copied its published pattern into one draft and
retained the receipt while Live and a sibling had no new term. The authenticated
web review submitted the ordinary form and navigated to the exact new calendar
and term. Screenshots cover 320, 393 and 1,024 px and light and dark variants.
The 21 focused backend and 2,394 mobile tests, both type checks, the backend
build, three Expo exports and conformance revision 602 passed. Native runtime
and the rendered Simulation walkthrough remain open.
[Named year preparation evidence](../artifacts/beta-polish-local/international-operations/named-year-preparation/verification.json).

Campus and programme calendar defaults use migration 359 and their existing
revision owners. The isolated migrator applied it once and did no work on
repeat. Authenticated HTTP verified programme saves, replay, selection from the
owning institution, stale-write refusal and explicit reset. An older programme
edit preserved the default and the existing course kept its original exact
teaching period. Two selected-world tests verified campus and programme changes
with unchanged Live and sibling rows. The campus change also preserved the
default when an older client omitted the field. The web walkthrough used the
campus's default for a new class and the programme's default for a new course,
then saved an explicit alternative to both and checked their exact stored
periods. Screenshots at 320, 393 and 1,024 px cover the existing editors and
course review. All 14 focused backend and 2,396 mobile tests, both type checks,
the backend build, three Expo exports and conformance revision 603 passed.
Native runtime and rendered Simulation checks remain open.
[Calendar defaults evidence](../artifacts/beta-polish-local/international-operations/calendar-defaults/verification.json).

Scheduled calendar defaults use migration 360. The isolated migrator applied it
once and made no changes on repeat. Compiled HTTP accepted a future programme
change, rejected a past date, preserved the pending change on an older edit,
cancelled it by revision, and replayed the original receipt. The existing
course retained its exact teaching period. A selected-world programme read
changed at the recorded virtual instant. A separate campus run checked the
milliseconds immediately before and at Kathmandu midnight after the campus
clock had been changed to Perth. Live and siblings kept their original values.
The ordinary web workflow saved, reloaded and removed a campus change, scheduled
a programme change and checked that new course setup still used the current
calendar before activation. Rendered captures cover 320, 393 and 1,024 px.
All 14 focused backend and 2,397 mobile tests, both type checks, the backend
build, three Expo exports and conformance revision 604 passed. Native runtime
and rendered Simulation walkthroughs remain open.
[Scheduled calendar defaults evidence](../artifacts/beta-polish-local/international-operations/scheduled-calendar-defaults/verification.json).

Programme intake uses migration 361. The isolated migrator applied it once
and did no work on repeat. Authenticated HTTP verified that the administrator
could load the exact campus and programme defaults and active intake windows.
The People command refused a teaching period, a foreign window, an unavailable
campus and a stale window revision. The accepted group retained its exact
optional campus and window through replay and a later programme default change.
The selected-world test saved the linked intake with an empty membership and
verified its absence in Live and a sibling. The ordinary web form cleared the
previous window when campus and programme defaults conflicted. It required an
explicit calendar to link the window and opened the saved group on confirmation.
Screenshots cover 320, 393 and 1,024 px and a light review. The review and create
actions cleared the dock after scrolling. All 23 focused backend and 2,398
mobile tests, both type checks, the backend build, three Expo exports and
conformance revision 605 passed. Native runtime and rendered Simulation
walkthroughs remain open.
[Programme intake calendar evidence](../artifacts/beta-polish-local/international-operations/programme-intake-calendar/verification.json).

### Calendar regional week display

An isolated synthetic owner saved the United Kingdom format, opened Calendar on
14 December 2026, saved the United States format, and reloaded the same route.
The first column and accessible dates moved from Monday-first to Sunday-first.
The selected date retained its exact value and exposed a pressed state on web.
Selecting 20 December navigated to that civil date. The signed-in guardian opened
the learner’s saved Attendance calendar in the same workspace, chose the same
date, and saw that a missing record stayed unrecorded. Calendar screenshots cover
320, 393 and 1,024 px, with light and dark at 393 px. All seven dates fit in a row
at 320 px. Month tests also cover territories that start on Friday or Saturday and
verify the Gregorian date is stable even under a locale with a different default
calendar. All 2,399 mobile tests, the mobile type check, the backend build, the
web, iOS and Android Expo exports, and conformance revision 606 passed. Native
runtime and rendered Simulation remain open. The calendar format is institution-wide on these cross-site screens.
[Receipt and captures](../artifacts/beta-polish-local/international-operations/regional-calendar-display/).

### First Attendance campus clock

A compiled HTTP and browser run used an institution in UTC−12 and a campus in
Pacific/Kiritimati. Their dates differed. Attendance setup chose the class's
campus weekday and exact teaching period, and a repeated request reused the
same class, roster and slot. The existing Attendance screen opened on the campus
date, let the owner submit a mark, and showed the submitted register after
reload. The stored mark used the campus date. Captures cover 320, 393 and 1,024 px.
A London/Perth service test also checked the projected recurring slot's UTC
instant, both daily availability readers, and the retained register interval
after a campus clock edit. The selected-world test exercised a campus midnight
on virtual time and checked Live and sibling rosters, slots and retained records.
All 51 focused backend tests passed, including the compiled HTTP suite and the
isolated world cases. Backend type check, build and conformance 607 passed. The
browser used the previously verified Expo export because the checkpoint changes
backend behavior. Native runtime and rendered Simulation remain open.
[Browser receipt and captures](../artifacts/beta-polish-local/international-operations/first-attendance-campus-clock/).

### Recurring timetable operating clocks

The disposable PostgreSQL database applied migration 362 once. The repeat applied
no changes. The recurring suite verified cross-date teacher conflicts, an
unambiguous correction, a room clock overriding a class placement, a dated
Perth-to-Kathmandu move, and retained instants after a campus zone changed. A New
York clock gap refused publication and the same refusal replayed. The selected
world kept its clocked publication and placement isolated from Live and a sibling.
The synthetic browser published through the existing review, showed both zones,
and checked the retained 09:00 local lessons at 01:00 UTC and 03:15 UTC on the
applicable dates. Reviewed captures cover 320, 393 and 1,024 px. There was no
page-level overflow, and the weekly grid retained its scoped horizontal scroll.

All 46 focused backend tests and 2,399 mobile tests passed. Both type checks, the
backend build, the Expo exports and conformance revision 608 passed. Native runtime
and rendered Simulation remain open.
[Browser receipt and captures](../artifacts/beta-polish-local/international-operations/recurring-operating-clock/).

### Assessment marking windows

Migration 363 applied to the isolated database and its repeat made no changes.
The Live tests covered early refusal, the first allowed local instant, a separate
audited late reason, a retained window after catalogue edits, and marking and
publication against the original teaching roster. Physical exams finalized
attendance before the window without creating marks, and automatic marking
opened inside the window. A captured Simulation branch opened a separate
class quiz at its virtual local midnight. The same cycle remained absent from
Live and a sibling, whose original assessment, result and report counts held.

The authenticated browser chose between parallel teaching periods, reviewed
the eligible marking window and saved it against the exact teaching period.
The ordinary creation endpoint still accepted a cycle without a window.
The upcoming quiz showed its local opening date and disabled Open marking.
The editor and confirmation had reachable controls and no horizontal overflow
at 320, 393 and 1,024 px. Six backend and 2,400 mobile tests passed, along with
both type checks, the backend build, conformance 609 and the three platform
exports. Native runtime and rendered Simulation remain open.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/assessment-marking-windows/).

### Report scheme grading windows

Migration 364 added an optional reviewed grading window to a report scheme.
The first report generation refused before the opening date without creating a
batch. The Live tests exercised the retained refusal key, a first release after
the window closed, exact accepted replay, independent review, publication and a
later correction. The class's original teaching period and learner survived a
calendar change. In a captured world, the same report owner generated at the
exact virtual opening time and replayed the accepted draft. Live and the sibling
retained their original records.

The authenticated browser selected a grading window from the exact teaching
calendar, reviewed and saved the draft on the window-aware endpoint and
verified that the ordinary endpoint still creates a scheme without a window.
With published results and an active scheme, the upcoming date disabled draft
generation on screen. The controls remained reachable at 320, 393 and 1,024 px.
Nine isolated backend cases, 2,400 mobile tests, both type checks, the backend
build, conformance 610 and three platform exports passed. Native runtime and
rendered Simulation remain open.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/report-scheme-windows/).

### Independent calendar week start

The existing institution profile stores the optional first weekday. The
compiled HTTP suite verified private-draft exclusion, ordinary member reads,
all invalid value forms exercised, stale and wrong-scope protections, legacy
omission preserving the selected Sunday, and resetting to the regional default.
Captured worlds kept their earlier Saturday after Live changed to Sunday.

The browser changed British-format Calendar to Saturday in Institution settings,
kept 14 December selected across 320, 393 and 1,024 px, then selected 20 December.
The authorized guardian saw the same week order in saved Attendance. The missing
date remained unrecorded, and both screens returned to Monday after reset.
The captures include a 393 px light view. Eight focused backend tests, 2,400
mobile tests, both type checks, the backend build, conformance 611 and web,
iOS and Android exports passed. The existing JSON profile required no schema
migration. Native runtime and rendered Simulation remain open.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/calendar-week-start/).

### Daily Plan operating clocks

Migration 365 adds an optional accepted clock to published periods. It applied
on the isolated database and the second migration run had no pending changes.
Daily Plan and recurring scheduling passed 37 source cases, including cross-date
teacher conflicts and continued support for teachers without app accounts. Two
captured-world tests passed, including a room clock edit and a cancellation
that left Live and the sibling world unchanged. Conformance 612, both type
checks, the backend build, 2,400 mobile tests and web, iOS and Android exports
passed.

Chrome published a Honolulu evening period through the normal review. The
compiled API retained the selected local date and the next-day UTC instant.
Reloading after a campus time-zone change retained the accepted period clock.
Draft, review and published views were checked at 320, 393 and 1,024 px. Native
runtime, rendered Simulation and wider multi-site closures and coverage remain
open.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/daily-plan-operating-clocks/).

### Calendar export uses accepted timetable clocks

A compiled HTTP regression published one-day and recurring periods at 23:00
Honolulu time for an institution using UTC. Both exported at 09:00 UTC on the
following day and kept the same UID after editing the campus time zone. The
one-day period matched across the administrator, assigned teacher and enrolled
learner. The legacy slot retained the institution conversion, and unauthorized
role scopes were refused. The captured-world test checked the substitute’s
export after a branch clock edit and cancellation. Live and the sibling still
exported the original accepted period. The export used an isolated database.
Production subscriptions and native calendar import were outside this run.
[Verification receipt](../artifacts/beta-polish-local/international-operations/calendar-export-operating-clocks/).

### Campus teaching closure scheduling

Migration 366 applied to the isolated source database and a repeat migration
found no pending work. Real schedule fixtures covered two campuses on the same
date, a class visiting the closed campus, retention of non-teaching activities,
independent closure rows, duplicate refusal, restoration and a replacement
with a new identity. Daily Plan retained the draft and refused publication
with the closed campus named. In a captured world, closure and restoration
changed only the selected timetable. The source and sibling had no branch
closure record.

The checks seeded the closure through the database and exercised the
timetable. The separate timeline checks below cover Core. The user-facing
closure command, attendance safeguards, notification targeting and rendered
acceptance remain open.
[Verification receipt](../artifacts/beta-polish-local/international-operations/campus-teaching-closure-scheduling/).

### Campus teaching closure timeline

The recorded closure uses the published period’s campus, including a room visit.
A class at an unaffected site kept its plan. Two independent sequences in a
captured world removed institution and campus closures in opposite orders.
Teaching stayed cancelled while either applied. The remaining closure stayed
linked to the cancellation, and the last removal restored the expected period.
A recurrence published under an active closure inherited that condition.
The captured world kept its own closure rows and journal events. The source
and sibling had neither. Exact replay preserved the original event after
removal, and a wrong-scope source attempt produced no event. The existing
institution closure test retained original, removed and replacement cover
outcomes.

These are schedule and Core checks using isolated fixtures. The app’s campus
closure editor, attendance guard, scoped audience and rendered acceptance
remain open.
[Verification receipt](../artifacts/beta-polish-local/international-operations/campus-teaching-closure-timeline/).

### Campus teaching closure editor and commands

The existing Working days and holidays editor reviewed a named campus, saved its
closure and removed the exact record through the compiled API. The selected
campus remained visible after publication. The browser verified the standard
app at 320, 393 and 1,024 px with no horizontal overflow and read back revision
two on removal. The compiled HTTP suite refused staff access, an unknown campus, a foreign
institution, a stale campus revision, an unrelated removal ID and closure of a day with
recorded attendance. Exact retries returned the same receipts. The sibling
campus kept its timetable, and the emergency notification queued only the
affected teacher, learners and guardian.

The run used synthetic data and a local browser. Native runtime, notification
delivery and Simulation acceptance were outside this round.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/campus-teaching-closure-commands/).

### London and Perth in one institution

An authenticated browser switched Today between London and Perth after
Perth had crossed midnight. On the same teaching date, both campuses
published a 09:00 lesson through the normal recurring timetable API. The
database retained 09:00 UTC for London and 01:00 UTC for Perth.

The Working days and holidays editor applied a Perth-only closure, then
an institution-wide closure on the same date. Removing either closure
first left the other effective. Removing the last closure restored the
original two lessons and their exact instants. The updated review clears
the preceding save message and explains both campus and institution-wide
publication. Captures at 320, 393 and 1,024 px record the review. This
walkthrough used synthetic records on the isolated ordinary application.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/london-perth-closures/).

### Attendance reconnect and restart

The ordinary register for a synthetic Perth school retained a mark across a
browser reload after an offline save. The test reconnected for sign-in and
kept submission blocked until the first delivery. The backend accepted it,
then the browser lost the response. After a second reload, sync reused the
same request bytes and idempotency key and recovered the original receipt.
The database held one capture batch and one mark. History showed only
revision 1. The device notice now describes submission as awaiting
confirmation, including when the connection drops after acceptance.
This run covers authenticated web restart and retry. A fully offline app
launch and native recovery remain open. [Verification receipt and captures](../artifacts/beta-polish-local/international-operations/attendance-reconnect/).

Two isolated browser journeys withdrew a staff recorder's exact membership
authority before an offline capture could sync. The server refused both
submission and roster reads, and the roster stayed hidden even when the
workspace refresh lagged and the following roster request returned 503.
After authority was restored and the page reloaded, the original capture
was still saved. No submission ran automatically. The clarified notice
shows that sync is paused; the user's retry sent the original bytes and key
and produced one accepted capture and one mark.
[Access-change receipts and captures](../artifacts/beta-polish-local/international-operations/attendance-revoked-reconnect/).

The Android QA walkthrough reproduced an already-open register disappearing
when its workspace refresh failed, even after a mark had been saved on device.
That exact recorder view now keeps using its unexpired signed roster during a
transport failure. Photo-assisted review, online submission and history still
require access to the service. The live walkthrough saved a corrected mark in airplane
mode without changing the accepted register on the server.

The original native capture survived two app restarts with authentication
reachable and syncing initially blocked. Dropping the first accepted response
left one server-side capture and mark. The retry sent the same bytes and key,
recovered the same batch and left one submission in history. The existing
Android debug client ran the current app bundle against an isolated API.
Fully offline authentication and iOS runtime were outside the passing run.
[Android receipt and captures](../artifacts/beta-polish-local/international-operations/android-attendance-recovery/).

### Dining serving hours across sites

An isolated UTC institution and a Honolulu dining hall reproduced the
draft editor showing UTC for a venue-local serving plan. The editor now
loads the selected serving clock. A reviewed 17:30 Honolulu draft retained
17:30 after the campus clock changed to Auckland and after the draft was
reopened for editing. The compiled HTTP case checked that 17:30 on March 2
is 03:30 UTC on March 3, that availability retains March 2 as the service
date, and that a mismatched reviewed clock cannot create a draft. The exact
replay returned the original receipt. Migration 371 added a nullable clock
without rewriting historic sessions. Existing weekly materializations can
resolve the zone from their retained plan. The legacy request still accepts
the original explicit UTC instants. [Receipt and captures](../artifacts/beta-polish-local/international-operations/dining-venue-clock/).

### Accommodation room clocks

The baseline compiled HTTP check reproduced missing time zones in room
choices. The corrected application refuses stale reviewed clocks before
creating a stay and keeps the reviewed zone and original instants on exact
replay. In the browser, an operator in London used a Honolulu room in a UTC
institution. March 2 at 17:30 and 18:30 saved as March 3 at 03:30 and 04:30 UTC.
After the campus changed to Auckland, the stay and its end-date editor still
used Honolulu. Revising the end to 19:15 saved 05:15 UTC and left the start
unchanged. The captured editor and review were checked at 320, 393 and 1,024 px.

Migration 372 adds a nullable clock. It applied once to isolated PostgreSQL
and did nothing on repeat. Legacy requests still accept exact instants without
the new field. Historical stays without a reviewed zone keep their labelled
device-time display. The authenticated browser flow, 28 focused backend
tests, 2,410 mobile tests, both type checks, the backend build, all three Expo
exports and the web-export verifier passed. Native runtime and Simulation
acceptance were outside this verification run.
[Receipt and captures](../artifacts/beta-polish-local/international-operations/accommodation-room-clock/).

### Resources loan deadlines across sites

The baseline compiled HTTP check reproduced an issue picker that returned the
item's campus but omitted its clock. In the corrected browser flow a London
operator issued a Honolulu camera kit due March 2 at 17:30. It saved as
March 3 at 03:30 UTC. After the campus clock changed to Auckland, the operator
opened the saved deadline in Honolulu time and extended it to 19:15.
The borrower saw the revised deadline and both due times in the history.
Recording the physical return cleared custody and kept the deadline and its clock.
The issue editor was checked at 320, 393 and 1,024 px.

Migration 373 adds a nullable clock without rewriting issued loans. It applied
once to isolated PostgreSQL and the repeat applied nothing. Compiled HTTP checked
stale clock refusal, borrower access, rejection of a borrower changing the due date,
and exact issue and extension replay. An older request without a reviewed zone
retained its original deadline and replayed successfully. All 39 focused backend
tests, 2,411 mobile tests, both type checks, the backend build, all three Expo
exports and the web-export verifier passed. Native and Simulation runtime checks
were outside this slice.
[Receipt and captures](../artifacts/beta-polish-local/international-operations/resource-return-clock/).

### Repair estimates across sites

The baseline compiled API omitted the repair site's time zone. A browser
handler in London now enters a Honolulu estimate of March 2 at 17:30 and
saves March 3 at 03:30 UTC. The reporter sees the same estimate after the
campus clock changes to Auckland. A new estimate uses Auckland, and the
history keeps the original Honolulu date and time. A note-only update
keeps the accepted estimate. The editor was captured at 320, 393 and
1,024 px.

Migration 374 adds a nullable clock to immutable repair receipts. It ran once
on isolated PostgreSQL and repeated without changes. Authenticated API tests
covered the stale-clock refusal, exact replay, the revised estimate,
institution fallback, and an older client's estimate without a zone.
A technician whose revised estimate was later than their access deadline
could neither view nor complete the job at the original expiry instant.
The pending-grant fixture already had a founder staff record on the baseline.
The regression compares counts before and after the grant and checks that
the technician receives neither an account nor a staff record.

The 36 focused backend tests, 2,411 mobile tests, both type checks,
backend build, all three Expo exports and web-export verifier passed.
Native and Simulation runtime checks were outside this slice.
[Receipt and captures](../artifacts/beta-polish-local/international-operations/repair-estimate-clock/).

### Mixed workspace presentation and reset

The baseline plan catalogue omitted the campus and programme formats needed
for an authorized draft review. A synthetic UK school and university shared one
workspace with a US campus and an Australian programme format. The founder
created a school class with its original-script title. The same course plan
in review, on the board and after saving showed the US site's date and clock.
Its academic label came from the programme. The enrolled learner could not
read the draft through the API. The published exact response retained the
site label without exposing authoring controls. The learner and a freshly
signed-in instructor saw the approved terms in the ordinary course view.

Resetting the site restored the programme format. Resetting the programme
restored the institution format and terminology for both the plan and the
returning instructor. The class and course identities, published plan revision,
exact site, occurrence date, UTC interval and participants matched across
the resets. The draft review was checked at 320, 393 and 1,024 px. The
verification adds one combined mixed-workspace case to the separate earlier
founder and campus-scope receipts.

All 39 backend tests, 2,412 mobile tests, both type checks, backend build,
three Expo exports and the web-export verifier passed. No schema migration
was required. Native runtime and the broader role review remain open.
Simulation is outside the current acceptance scope.
[Receipt and captures](../artifacts/beta-polish-local/international-operations/mixed-presentation/).

### Multi-programme academic workload

The opt-in `backend/test/international-academic-workload.integration.test.ts`
creates 12 programmes with separate calendars and overlapping, identically
named periods. It uses authenticated routes for 72 courses, 144 activity plans,
four sites and a school class. It checks complete pagination, exact programme
and calendar membership, campus scope, learner access and roster-count
visibility, and exact course and plan replays after publication.

The owning catalogue reads batch related rows for the already authorised page.
Database queries fell from 166 to 18 for a 25-plan page and from 53 to 15 for
a 10-course page. The test caps the counts at 30 and 25 respectively. Baseline
and updated runs record eight loopback requests per route, starting with a
fresh API process and a running PostgreSQL instance. The receipt also records
existing PostgreSQL indexes on the relevant tables. No index or schema change
was needed. These samples cover one synthetic workload and describe local
measurements. They establish no production latency target.

The workload, 52 backend regressions, backend type check and standard build,
18 focused mobile tests and the mixed workspace browser repeat passed.
The browser used the previous verified web export and the rebuilt API.
[Workload evidence](../artifacts/beta-polish-local/international-operations/international-workload/verification.json).

### Staff leave cover across campus clocks

A synthetic UTC institution reproduced a morning leave preview that missed
two published lessons. The recurring Honolulu class ran on the previous
local date. The Kathmandu daily-plan class ended exactly at noon UTC.
The preview and the authorized approval now use the published intervals.
The new regression verifies two cover tasks, exact replay, exclusion from the
afternoon preview, expiry at the Honolulu lesson's end and a configured
fallback at the Kathmandu lesson's deadline. Dated duties and old timetable
entries continue through their existing owners.

The current Expo web export and compiled API were checked at 320, 393 and
1,024 px. A signed-in teacher saw the two lesson zones in the ordinary
preview. A learner's direct preview request returned 403. The backend ran 68
in-scope tests and the mobile suite ran 2,412. Both type checks, the backend
build, all three Expo exports and the web-export verifier passed.
[Coverage evidence and screenshots](../artifacts/beta-polish-local/international-operations/staff-leave-operating-clock/verification.json).

### Cross-campus replacement availability

The baseline accepted an offer for a Honolulu lesson while the replacement
teacher had a Kathmandu lesson that overlapped on the next civil date.
On isolated PostgreSQL, migration 375 makes the effective timetable use the
same leave interval as the Staff owner. The migration applied once and the
second standard run applied nothing. Existing timetable and coverage records
were retained.

The compiled HTTP case refuses the overlapping class, institution morning
leave and already-offered cover. It permits an adjacent class and afternoon
leave. A new clash after the offer is refused at acceptance. Once the clash
is removed, the same response succeeds and a retry returns the original
substitution. The effective timetable identifies that replacement on the
original Honolulu date. The replacement's cover view shows that date and the
Pacific/Honolulu time zone. A different staff account cannot respond to the offer.
Configured candidate selection shares the predicate, and its configuration and
evidence tests pass. A full configured-delivery walkthrough and native
runtime remain open.
The focused run passed 82 backend cases and 2,412 mobile cases. Both type
checks, the backend build, the three exports, the web-export verifier and
browser checks at 320, 393 and 1,024 px passed.
[Verification receipt](../artifacts/beta-polish-local/international-operations/cross-campus-cover/verification.json).

### Standalone activities and cover

The compiled baseline offered Honolulu cover while the selected replacement
was required to attend a recurring Kathmandu briefing. The conflicting date
was outside the briefing's materialized window. Cover now checks the
Activity owner's published recurrence and reviewed roster before manual or
configured assignment and before acceptance. The HTTP regression refuses the
original offer, makes the replacement available when the briefing is cancelled,
and refuses acceptance after a new activity is published. Cancelling that
activity permits the same response to succeed and replay exactly once.

From the other direction, Activity Planning refuses publication against
accepted teaching and operational cover. The test covers a dated activity,
an unbounded weekly activity whose conflict lies beyond its materialized
window, and a permitted adjacent activity. No migration was required.
The forward check also reads Event and Examination footprints through the
existing occurrence owner. The new HTTP fixture exercises operational
Activity Planning. Independent Event and Examination authoring remain open.
Configured Offer delivery has a separate receipt below.
The neighboring People regressions also reproduced two obsolete fixture
assumptions on the baseline. Group membership now compares every linked
staff account before and after the operation. The Assessment picker case
uses the provisioned founder profile and still checks duplicate refusal,
canonical name correction and an unchanged account name.
The final isolated run passed 115 cases across ten suites, with four
out-of-scope cases skipped. The backend type check and standard build passed.
The recipient's browser reopened the exact cover at 320, 393 and 1,024 px with
the existing verified Expo export and the rebuilt API.
[Verification receipt](../artifacts/beta-polish-local/international-operations/standalone-activity-cover/verification.json).

### Configured cover delivery

A normal leave approval used an explicitly approved replacement rule in
disposable PostgreSQL. The first authorized candidate had a published Kathmandu
activity that overlapped the UTC class. The available candidate received one
Work item and the exact notification. The normal outbox publisher materialized
only that synthetic event. Work preserves the Core trace and opens the offered
revision rather than the earlier opened revision. The recipient accepted the
exact offer. The stale revision and alternate account were refused. Exact retry
retained one timetable substitution and closed the Work item.

The rendered web check uses an offer and a notification retained from the old
build. It follows Work to the correct revision, opens the historical
notification, checks that the ordinary My assignments entry still works, and
accepts the same cover in the app. The receipt includes captures at 320, 393
and 1,024 px. Both type checks, the backend build, 83 relevant backend tests,
2,412 mobile tests, the three Expo exports and the web-export verifier passed.
No schema migration was required. Native runtime, institution-facing activation
of the replacement rule and expiry/escalation acceptance were outside the check.
[Verification receipt](../artifacts/beta-polish-local/international-operations/configured-cover/verification.json).

### Cover response deadline and expiry

The preceding compiled API left a configured Cover Offer pending after refusing
a late reply, and produced zero overdue events. The Staff worker now uses the
exact retained offered revision and approved times. It sends one overdue
notification to current administrators, makes the recipient's Work link a status
view, and closes the Offer at expiry. Future duties can return to manual review
independently of the day-of-duty fallback policy. If the existing fallback is
already due, that decision takes precedence. Explicit reassignment closes the
old Core message and permits only the new recipient to answer. Expiry or
replacement retains the original route and creates no substitution by itself.

The authenticated disposable fixture exercises the original accepted route,
missed response, repeat workspace reads, one expiry outcome and notification,
manual replacement, exact acceptance replay, and an additional explicit
replacement of an open configured Offer. The administrator and former recipient
receive status refresh events, with notifications addressed to administrators.
The browser opens the retained expiry notification, checks the former recipient's
closed response at phone and desktop widths, submits a reviewed new offer and
accepts it on the recipient's account. Both roles passed at 320, 393 and
1,024 pixels. The focused administrator screen removes list filters and uses a
formatted date. All 55 focused backend and 2,419 mobile tests, both type checks,
backend build, three Expo exports and the web-export verifier passed. Two
out-of-scope Simulation tests were skipped. The [receipt and captures](../artifacts/beta-polish-local/international-operations/cover-response-expiry/)
retain the actual tests and UI. The configured behaviour versions are seeded in
the isolated fixture. Institution-facing approval of replacement rules and
native runtime remain open. No migration, production deployment or Simulation
runtime check was required.

### Staff cover offer rule approval

The previous compiled API had no institution-facing cover-offer configuration
endpoint (404). The current editor is under Operating rules → Leave cover. A
current attributed administrator reviews explicit person/account pairs, candidate
ordering and pool, response deadline, expiry, reason, and the exact outstanding
configured offers. The existing Core configuration is the approved source, read
through its selected-world configuration port. No parallel policy table or
migration is needed. The activation command retains the exact result for
actor-scoped recovery. The rule can be disabled, and an earlier configured route
without this approval source is shown and can be replaced.

Compiled HTTP verified administrator access, staff refusal, invalid person/account
pairs, stale outstanding-offer review, retained approval replay and conflicting
replay, retirement of an older route, selection of the actually available colleague,
response and expiry, and exact replacement. A scoped disposable trigger refused
the final activation event after the candidate withdrawal, proving that the rule,
grants, task and retained Offer rolled back together. Retry of the same approval
then withdrew one outstanding configured Offer, left existing accepted duties
intact, and stopped new automatic delivery. Manual cover still worked. The
short-lived expiry fixture still used an explicitly seeded timing version to avoid
waiting one minute or more; ordinary activation, reapproval and disabling used
the authenticated owner API.

The browser opened the normal Operating rules entry, approved a selected
colleague, reloaded the saved rule, confirmed the existing leave reviewer, and
approved a real synthetic leave. That staff member opened the resulting Work Offer.
Disabling the rule returned the reviewed duty to manual review and the same
staff account saw the withdrawn Offer without response controls. The initial
browser run found the fixture's review delivery was unconfirmed and recorded
that refusal; the repeat used the existing reviewer confirmation flow. The
final captures were inspected at 320, 393 and 1,024 pixels, including the approval
and disable dialogs. The first layout was refined with labelled choices and
compact horizontal switches. All 59 focused backend and 2,420 mobile tests,
both type checks, standard backend build, three Expo exports and web-export
verification passed. Two out-of-scope Simulation cases were skipped. No native
runtime, production deployment or tester-preview change was made.
[Receipt and captures](../artifacts/beta-polish-local/international-operations/cover-offer-rule-approval/).

### Event staffing and examination availability

The baseline accepted cover during a published Event duty and scheduled a
physical Examination over an accepted invigilator's Honolulu activity on the
previous civil date. A separate browser run found that the administrator's
manifest omitted Event coordination despite the owning API permitting it.

The compiled Event and Staff routes now refuse both booking orders. Cancelling
the Event releases the duty while retaining the published Honolulu occurrence
after a change to Kathmandu. An adjacent Event publishes. The isolated
Examination test uses an already accepted fixture invigilator and checks that
conflict refusal precedes candidate freeze, cancellation releases the duty, and
the review can be repeated without another effect. The updated Expo web client
reopened the administrator's draft, attempted publication three times and
displayed the accepted-cover conflict at 320, 393 and 1,024 px. The exact
recorded refusal releases the pending lock and keeps the draft editable.
A mobile regression exercises lost-response recovery and mismatched receipts.
The final run passed 101 backend tests, with six out-of-scope tests skipped,
2,413 mobile tests, both type checks, regular backend build, three Expo exports
and web verification.

Previously published Event records and their attendance remain intact. Old
snapshots without a staff commitment use the later read-only availability check.
Physical Exam
creation through the full invitation workflow has subsequent authenticated API
evidence below. Native runtime requires separate evidence. The older seed-dependent Event suite could not obtain its
required existing school fixture. The rendered draft still shows the device
clock and generic location label. The subsequent venue-clock verification
addresses these issues.
[Verification receipt](../artifacts/beta-polish-local/international-operations/event-cover/verification.json).

### Event venue clock authoring

Migration 376 retains the exact reviewed Event and session time zones and
keeps older records' UTC instants. The real compiled API confirmed the
catalogue clock, venue labels, inherited and independent session clocks,
and unlocated institution time. A mismatched review and a campus time-zone
change before publication were refused. Reopening a published Event after
the venue clock changed retained the original zone and instant.

The browser editor ran in London with a Kathmandu venue. The entered
13:30 local time became 07:45 UTC, for both the Event and session. Reopening
showed the named workshop room and retained venue clock. The mobile contract
checks include explicit alternate locales. Migration applied once and repeated
with zero changes on isolated PostgreSQL. The focused backend run passed 28
cases. All 2,415 mobile tests, both type checks, backend build, three Expo
exports, web verification and the browser review passed. The subsequent legacy
Event duty verification addresses earlier missing staff commitments. The later
physical examination invitation and readiness check covers the owning API.
The venue clock and native runtime remain separate acceptance items.
[Verification receipt](../artifacts/beta-polish-local/international-operations/event-clock/verification.json).

### Legacy Event duty availability

The previous compiled release accepted a staff cover response (HTTP 201) during
an Event whose older retained schedule omitted the duty claim. The updated Event
owner query and common conflict engine reject both cover acceptance and new
activity publication (409). The regression also models a published Event session
that predates the occurrence store. Cancellation releases both bookings, and the
availability check creates no occurrence or staff roster rows. These fixtures
explicitly model earlier retained shapes in disposable PostgreSQL. Existing
historical Event records, attendance and Core publication evidence are not
rewritten. Organizer authority alone does not reserve a person.

The compiled API passed all 19 staff tests. The adjacent suite run passed 60 of
61 tests; the remaining source unit assertion expected the old teacher adapter
signature. Its fixture now includes the canonical teacher-person argument, and
all 10 source and planning unit tests passed on repeat. Together the corrected
checks cover 61 distinct tests. Backend type check and build passed with the
standard compatibility lock at revision 646. No migration or mobile changes
were required. The local preview remained available (HTTP 200). No Simulation
runtime, native runtime or production deployment was performed.
[Verification receipt](../artifacts/beta-polish-local/international-operations/legacy-event-duty/verification.json).

### Daily Plan Event and Examination conflict recovery

Three regressions on the preceding source checkpoint demonstrate that a Daily
Plan could publish over a staff Event, an accepted Examination invigilator, or
only part of an earlier class test. The current shared conflict engine refuses
those changed periods and continues to allow the contained same-class,
same-subject legacy test. The Event fixture compares a Kathmandu lesson with a
Honolulu commitment from the preceding civil date. The Examination fixture uses
an accepted invigilation assignment and the real Assessment publication owner.
The refused Daily Plan retains its previous published version and editable
draft. Cancellation releases the conflicting commitment. A new command can
then publish, and the original rejected command remains rejected.

The compiled authenticated HTTP test replays the exact saved 409 after the Event
is cancelled, refuses the same key with different input, and publishes through
a fresh command. The mobile journal test restores a lost response with the
original key and releases the lock only for matching actor, school, plan,
revision and operation. The adjacent run passed 63 backend tests with one
out-of-scope test skipped. All 2,416 mobile tests, both type checks, backend build,
three Expo exports and the production web-export verifier passed. The regular
build lock is revision 647. Synthetic fixtures were isolated. The standard
web preparation includes the repository font license and excludes the local
attendance preview link from the temporary production export. No schema
migration, browser interaction, native runtime or production deployment was
required for this focused check. Simulation runtime remains outside current
acceptance. [Verification receipt](../artifacts/beta-polish-local/international-operations/daily-plan-owned-conflicts/verification.json).

### Physical examination invitation and readiness

The preceding compiled API said the exam could be scheduled when its accepted
invigilator had a lesson in Honolulu on the preceding civil date. The readiness
query now uses the exact effective teaching interval, including retained dated
and recurring operating clocks, and compares neighboring dates by actual
instants. A Kathmandu lesson with overlapping wall-clock labels but a disjoint
UTC interval no longer falsely blocks the examination. The diagnostic names the
lesson's local date and zone. Canonical teacher-person assignments are compared
with the authorized invigilation accounts, while breaks and cancelled periods
are excluded.

An authenticated synthetic school administrator approved the invitation rule
through its ordinary endpoint and repeated the same approval. A separate staff
account saw one Core-linked Work offer, accepted and replayed the exact response.
The unrelated staff account was refused. Scheduling first refused missing
acceptance and then the actual Honolulu conflict without freezing candidates.
After the adjacent Honolulu and disjoint Kathmandu lessons were published,
readiness became clear and the administrator scheduled the exam. The accepting
staff account started the sitting, recorded two synthetic candidate observations
and completed it. Invigilator access excluded marks and publication history.
The existing course practical API journey also passed with its frozen roster,
reviewed course transfer, amended room and date, renewed invitation, attendance,
incidents and completion.

Twenty distinct backend tests passed across the focused class/assessment,
examination, invitation and course cases. One Simulation case was skipped.
The backend type check and build passed at standard lock revision 648. No schema
migration or client change. The local preview remained available. The exam site
in the new fixture was UTC, matching its institution. Physical exam authoring
and presentation for a venue with a different clock, rendered and native
runtime checks, and broader cross-role acceptance remain open. No production
or device installation was performed. [Verification receipt](../artifacts/beta-polish-local/international-operations/exam-readiness-invitations/verification.json).

### Examination venue clock authoring and retained history

The preceding compiled API accepted an incorrect reviewed room clock (201).
Migration 377 adds nullable operating-clock and frozen roster-date columns.
The class physical examination journey checks a Honolulu venue under a UTC
institution, with the venue date inside the selected one-day cycle despite the
next UTC date. It rejects a stale clock, freezes the venue-local roster date,
compares teaching conflicts by actual instants, retains the clock and roster
after a campus clock change, and recovers the date through the legacy retained
footprint. The course practical journey uses Kathmandu then a reviewed Tokyo
amendment, while keeping the exact prior clock and invitation evidence. Calendar
reads can select their own view clock without changing the exam's saved instant.
The isolated migration applied once and repeat applied zero changes.

Thirty-one distinct focused backend tests and all 2,418 mobile tests passed.
Both type checks, the backend build, web/iOS/Android exports and production
web-export verification passed. The [receipt and captures](../artifacts/beta-polish-local/international-operations/examination-venue-clock/) retain the exact logs.
The browser edits a Kathmandu room arrangement from a London device and
recovers the reviewed wall time and UTC instant. Complete rendered creation,
native runtime and the wider cross-role acceptance remain open. Simulation and
translation remain outside the current scope. Production and the tester preview
were left unchanged.

### Programme eligibility in elective selection

The current checkpoint reran five university and report cases. They retained
distinct parallel sections, dated lab intersection membership and course
enrollments through transfer, moderated results and report release. Two
offerings of the same subject remained separate on the report, with GPA
weighted by their respective credits. The compiled HTTP case rechecked
own-person report access, and the class report regression preserved the
teaching calendar from assessment through issue.
[Current test results](../artifacts/beta-polish-local/international-operations/london-perth-closures/verification.json).

The authenticated API regression places two catalogue programmes in the same
teaching period. On the preceding build the list incorrectly offered the other
programme. The current list excludes it, direct review refuses it, and a
compatible course with a legacy programme code still reaches review. The change
uses the existing academic context and needs no data migration. Finance,
published lab rosters, assessment and report suites cover their existing paths.
This checkpoint covers backend eligibility. Mixed-intake browser and native
acceptance are still open. Simulation acceptance is deferred by the owner.
[Verification receipt](../artifacts/beta-polish-local/international-operations/elective-programme-eligibility/).

### Mixed university scheduling and hybrid workshop planning

The compiled standard app creates programme intakes and runs the same subject
in two offerings on separate teaching calendars with overlapping dates. An
unenrolled intake member stays out of the shared lab. A conflicting parallel
session is refused. Applying a reviewed elective transfer creates one future
replacement, retains the earlier roster and the visible cancellation, and
leaves the other section and all group memberships intact. The same suite
covers grade and report separation in its separate course fixtures.

Plan an activity accepts a campus room and optional online link. Published
non-credit hybrid and online workshops retain their reviewed clocks. A joining
link is visible to the scheduled learner and absent from an unrelated learner's
result. Rendered evidence covers the existing planner's editor and save review.
Native runtime and a founder-to-operation vocational walkthrough remain open.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/mixed-university-workshops/).

### Rolling coaching membership and attendance

A synthetic coaching group publishes an online recurring plan with no class,
academic year or programme. The attendance owner submits the original register.
Future join and end dates stay on the exact registrations, overlapping
enrollment is refused, and repeating the accepted end command returns the
same date. A separately reviewed plan revision changes the eligible roster
from the selected day. Historic attendance remains submitted against the
original occurrence. The browser exercises batch creation and both date
controls through Academic setup and Manage group.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/rolling-coaching/).
The current browser build repeated batch creation and both date controls.
The dated attendance regression also passed against the current isolated
backend. [Browser repeat](../artifacts/beta-polish-local/international-operations/rolling-coaching/current-browser-receipt.json).

### Vocational workshop from setup to publication

A synthetic founder starts a workshop in Academic setup, appoints an
instructor, adds a learner and publishes an online session in the shared
planner. The browser uses Honolulu, the institution uses UTC, and the
session stays at 09:00 Kathmandu time after reload. The scheduled learner
sees the joining link, and the unrelated learner cannot see the workshop.
The fixture has no academic term, school
class, course credits or campus room. The browser verifies the scheduling
control at 320, 393 and 1,024 pixels. The preceding hybrid-workshop receipt
separately covers a reviewed room and online link on the same plan.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/vocational-workshop/).
The current browser build repeated the online workshop and both learner
visibility outcomes. The compiled hybrid publication regression passed.
[Browser repeat](../artifacts/beta-polish-local/international-operations/vocational-workshop/current-browser-receipt.json).

### Student Care emergency guidance and external authority

Protected intake in synthetic US and Indian institutions directs people to
emergency services where help is needed. It offers no dial action because
the concern has no verified incident location. On the assigned case, the
external-report form requires the authority contacted before saving. The
compiled application records the selected authority and continues to refuse
case access to unassigned staff. The scope covers operational evidence
recording. Live calls and statutory reporting were outside the test.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/regional-care/).

### Regional Fees admission and recovery

On isolated PostgreSQL, completed non-India profiles refuse new single,
legacy student and collection charges, paid event publication, and a first
paid RSVP. Exact accepted commands and existing INR amounts remain readable.
Provider tests use a mock to verify that a non-India, draft or unrecognised
country makes no new Razorpay order call. An already persisted order
reconciles and produces its existing verified test receipt after a country
change. UPI settings retain their saved value for authorized Finance readers
and are omitted from family payment guidance outside India.

The compiled HTTP check issues an INR charge, changes the synthetic
institution’s configured country, obtains a 409 for a new charge and reads
and replays the original. The mounted Finance ledger retains the invoice
and recovery controls and routes a restricted authoring link back to
Charges. The browser confirmed the normal beta route still shows the
existing paused state. Seed-dependent legacy Events suites could not start
on this isolated database. Regional Events assertions use their own fixtures.
Native UI, real payment providers and Simulation acceptance were outside
the check. [Verification receipt](../artifacts/beta-polish-local/international-operations/regional-fees/verification.json).

### Governance policy jurisdiction

The preceding compiled build failed two tests. Its profile endpoint accepted
an explicitly submitted India pack for a UK profile, and its workspace
presented the seeded India default despite completed Australian Institution Setup.
The current build passes both cases. It recalculates the pack carried by older
editors, returns a pending out-of-scope review to draft, and retains the published
policy and acknowledgement verbatim. Direct draft, submit and publish attempts
outside the current profile are refused. A source drafted before confirming
the regulatory jurisdiction leaves the jurisdiction blank.

The authenticated Expo web test saved the suggested UK country through the
existing regulatory profile editor. The register explained unavailable templates
at 320, 393 and 1,024 pixels. A direct link offered no draft action. Confirming
India activated the existing 13 school templates. Screenshots cover the country
picker, empty register, held template and supported register. Both type checks,
backend build and web export passed. Native and Simulation runtime acceptance
were outside this check.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/regional-governance/).

### Selected campus operating day in Today and Work

The previous compiled app lacked a campus operating date and displayed the
institution day for the selected campus. The current browser test switches
between Kiritimati and Honolulu on the same signed-in workspace. Their dates
differ, the selected campus excludes its sibling’s activity, and the Helsinki
seminar keeps its published date, wall time and zone. Captures at 320, 393 and
1,024 pixels showed no horizontal overflow. A fixed-clock projection check
also covers London and Perth.

Compiled HTTP covers the accepted academic period after the institution clock
changes and preserves its source link date. The dining owner test keeps hours
on their original plan date while using the selected campus’s civil-day
boundary. Migration 367 adds the timetable overlap index and a second migration
run applies no SQL. The Day Plan authoring audit separately reproduced an
institution-day refusal when a western campus was still on its current day
without an existing pending period. Existing past and started-period protections
remain in place. Device runtime and Simulation acceptance were outside this
check.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/workspace-clocks/).

### Daily Plan authoring across campus midnight

Migration 368 adds an optional one-day campus with an institution-scoped
foreign key. The authenticated web review prepared the draft on 17 December
in Honolulu when the institution was on 18 December in Kiritimati. The
draft date and campus survived reload at widths of 320, 393 and 1,024 pixels.
Compiled HTTP covered the former refusal, the exact retry, campus replacement
conflict, invalid campus and learner denial, and the accepted period’s operating
clock. The focused owner test also blocked publication outside the campus
term and rejected a rewrite after the roomless period began.

Both type checks, the backend build, web export, migration and migration
repeat passed. The focused run passed 13 backend and 2,406 mobile tests.
A wider compiled timetable run found two failures reproduced on the previous
build. Publishing a supplemental class activity displaces repeating academic
periods in the effective timetable. The occurrence fixture also expected a
09:00 UTC workshop before a noon academic period whose accepted campus clock
puts it at 06:30 UTC. The following checkpoint verifies the timetable correction and test fixture.
Native runtime and Simulation were outside this check.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/day-plan-campus/).

### Recurring timetable and supplemental activities

Migration 369 restores the academic-only selection lost when the campus
teaching closure migration replaced the timetable function. Supplemental
activities remain in their own occurrence feed. Compiled HTTP verifies the
legacy periods remain visible in the learner’s timetable and the scoped
agenda retains each source once. The cross-zone fixture now checks the
accepted UTC instants. An overlapping change in Daily Plan returns HTTP 409
and leaves the existing publication intact. Saving the period at a free
time allows publication.

Eight backend suites passed 58 tests, with three Simulation cases outside
scope. All 2,406 mobile tests, both type checks, backend build, web export and
the repeatable migration passed. The authenticated browser checked the owner
agenda and learner timetable. At 320 pixels the date control now has room
for all digits, and both arrows still work. Learner captures at 393 and
1,024 pixels were also reviewed. The subsequent staff leave audit reproduced a
409 on an afternoon activity with morning-only leave. Publishing a control
activity before that leave returned 200. The leave fix, native runtime and
final acceptance remain open.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/timetable-source-precedence/).

### Approved leave during activity publication

The previous compiled backend rejected both a workshop starting at noon
after morning leave and a workshop ending at noon before afternoon leave.
The current compiled HTTP cases approve leave after the activities are
drafted and recheck the current leave during publication. The Kathmandu
institution cases use UTC activity clocks to test the correct local date
across UTC midnight, the exact noon boundary, a session crossing noon, and
full-day leave spanning two dates. Refused publications leave the original
draft and revision available for correction. Eight backend suites passed
72 tests. Backend type checking and the application build passed.

The follow-on visit audit found that both campus and room choices in Honolulu
return the institution’s UTC clock to Arrange visit. Entering 09:00 with
that clock schedules the visit for 23:00 on the previous local day. The
following checkpoint verifies the destination-clock fix. Native runtime and
Simulation were outside the leave check.
[Verification receipt and visit audit](../artifacts/beta-polish-local/international-operations/activity-leave-interval/).

### Arrange visit destination clock

Migration 370 adds a nullable reviewed clock to the visit without rewriting
accepted times. The browser entered 09:00 in Honolulu and confirmed 19:00 UTC
on the owning record. Switching the draft to Kathmandu showed the next local
day and preserved the instant. Switching back and reloading the saved visit
restored 09:00 in Honolulu. The editor rendered at 320, 393 and 1,024 pixels.

Authenticated regression tests cover room and whole-campus options, a stale
clock refusal, exact replay, unchanged accepted schedules after campus clock
changes, organiser sharing, public preview and registered visitor readback.
The five focused backend suites passed 30 tests and mobile passed 2,407.
Both type checks, backend build, web export and the migration repeat passed.
Native runtime and Simulation were outside this check.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/visit-destination-clock/).

### Calendar-year school acceptance

A fresh synthetic Australian school used the public account, institution
setup, catalogue and first Attendance HTTP routes. The selected January–
December teaching period carried through to the class and learner enrolment.
Replaying first Attendance recovered the same records. In the browser, the
founder submitted a present mark, reloaded, supplied a reason for changing it
to absent and reviewed both stored revisions. Individual history entries
distinguish the initial mark from the correction without changing their IDs.

The pre-fix HTTP regression reproduced a future teaching closure that
removed the period but still promised that attendance would open. The fixed
register shows that no attendance is required and offers no submission;
an upcoming teaching day still shows that attendance opens on its date.
The browser reviewed and published the closure. The register’s exact civil
date, the calendar’s selected day and the corrected mark were verified
through reload and an independent week-start change from a new sign-in.
Attendance and Calendar were inspected at 320, 393 and 1,024 pixels.
The full founder UI onboarding, returning restricted roles, existing-school
upgrade, and native runtime require separate evidence. Simulation is
outside the current scope.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/calendar-year-school/).

### Existing split-year school upgrade and rollover

The rehearsal built a synthetic school against the archived backend at
`067cc27` and migration 352. One class had a home room and one had only a
campus. The owning services accepted attendance, committed a reviewed CSV
import and published a reviewed report. The current migration runner
advanced the same isolated PostgreSQL database through migration 370 and
applied zero migrations on repeat. Twelve original record groups had
matching hashes before the upgrade, after the upgrade and after preparing
a later year. They include the original academic year spelling, both
placements, imported enrolment and receipt, attendance and issued results.

The Expo browser selected the legacy source year and prepared an inactive
institution term with two draft class timetables. The active teacher,
subject, weekday and times survived in the copied period. No enrolments,
attendance registers or report releases were created for the target term.
Replaying the exact preparation and import requests returned the original
receipts. The administrator reopened the issued report, and the guardian
could read the same 80% report after reload while the administrator
endpoint refused that guardian.

The previous app refused a historical daily register to an administrator
with the existing read-only Registers capability, even though the register
API allowed the read. The updated detail and history open with that exact
scope. The rendered read-only view exposes neither recording nor review
controls, and navigating it emitted no attendance mutation. A wrong class
scope and a teaching-session request still fail the client admission check.
Four backend suites passed 38 focused cases, and the mobile suite passed
2,408 tests. Migration interruption, native runtime and the remaining role
matrix are outside this receipt. Simulation remains deferred.
[Verification receipt, fingerprints and captures](../artifacts/beta-polish-local/international-operations/existing-school-upgrade/).

A second synthetic school tested a process interruption. A held database
lock paused migration 353 within its DDL transaction. After terminating
that migrator, PostgreSQL exposed neither the new calendar table and term
columns nor a ledger entry for 353. The normal runner then applied all
18 remaining migrations through 370, and the repeat applied zero.
Twelve original record groups matched before the interruption, after it
and after retry, including the issued report and submitted attendance.
[Interruption receipt and fingerprints](../artifacts/beta-polish-local/international-operations/interrupted-calendar-upgrade/).

### Founder setup after a fresh sign-in

The preceding web build reproduced a missing Back control when a mixed
founder resumed directly at review. The current setup connects that control
to the existing managed Back action. At 320, 393 and 1,024 px, the revised
browser flow retained the private draft, entered learning setup from review
and kept both education modes, the approved term and the Unicode name.
A retry sent the exact accepted save after its first response was dropped.
The browser then created a school class and a university programme in the
same institution. The saved class was also checked in PostgreSQL.
A separate earlier browser build verified first-group creation and retained
regional defaults for US coaching and Australian vocational founders.
Fourteen isolated backend tests passed. Native runtime, terminology reset
as a returning staff member and the broader authority pass remain open.
[Mixed founder receipt and captures](../artifacts/beta-polish-local/international-operations/visual-founder-onboarding/).

### Returning workspace access and recurring timetable clocks

An authenticated browser used the Workspaces chooser to switch from a
fictional UK mixed institution to an Australian staff workspace and back.
The staff scope did not show the first institution's controls or read its
preferences. The founder cleared a custom term in Institution settings
and Academic Setup returned to the default vocabulary. The fixture then
downgraded the administrator while the browser session remained signed in.
The reopened screen removed the editor and identified the access decision.
A temporary manifest failure offered Retry and a successful retry restored
the current access message.

Isolated HTTP checks cover the same account's two memberships, exact replay,
stale writes, a demotion and eventual membership revocation. The existing
registered-visitor flow also checks that both academic preference routes
remain unavailable while the visitor retains their own visit. In recurring
scheduling, New York's hour-long transitions and Lord Howe's half-hour
transitions all leave ambiguous or nonexistent periods in draft. Repeating
the same command leaves the revision and published occurrences unchanged.
[Verification receipt and captures](../artifacts/beta-polish-local/international-operations/returning-workspace-access/).

### Regional format in the scoped timetable

A campus-appointed staff member opened the same published class in a UK
mixed institution and its US branch. The previous agenda showed the
institution or browser format even with the branch selected. The agenda
now uses the institution's approved format across assigned areas and the
approved campus format for an exact campus selection. The branch showed
`Dec 17, 2026 · 1:15 PM` and returned to `17 Dec 2026 · 13:15` when its
override was cleared. Both views kept the same published UTC lesson.

The staff member saw the original non-Latin institution and class names,
and a new sign-in returned the approved terminology. The agenda withheld
unassigned campuses and participant details, and the learner could not
open the staff view. Revoking the appointment removed the view. The
browser inspection covered 320, 393 and 1,024 pixels. Browser-native date
input formatting and native runtime were outside this check.
[Scoped timetable receipt and captures](../artifacts/beta-polish-local/international-operations/scoped-timetable-format/).

### Android geography and campus appointments

In a clean user on the Android QA emulator, a founder created an account
against the isolated backend and entered a mixed school and university draft.
The original country search found “Britain (UK)” but returned no match for
“United Kingdom.” The updated native picker found the country by its name and
by `GB`, and found the London time zone by `Europe/London`. The editor uses
English language and region labels where the runtime lacks display names.
An app restart restored the private draft, including the selected country,
time zone and both education modes. The founder used Back from review,
completed setup and saved the first class through Academic Setup. PostgreSQL
confirmed one Year 8 A class in the 2026–27 academic year and the retained
London clock. This walkthrough used the current Metro bundle and the
emulator's existing debug client. A fresh arm64 debug build then installed in
the same QA user. The signed-in workspace reopened, and the founder found the
same class through More, Campus setup and Academic structure. The first
launch of the older client showed a slow-start warning, which cleared on a
warm relaunch.

Five authenticated campus checks cover the campus, department and building
appointment boundaries, role revocation, and the selected-campus Today and
Work projections. They used a running compiled API with isolated data after
the cold test startup exceeded its timeout. The combined multi-site acceptance
and iOS runtime remain open.
[Android and campus scope evidence](../artifacts/beta-polish-local/international-operations/android-geography/).

## Profile details placeholder · 16 December 2026

A 393-pixel localhost browser review used a synthetic account to check the profile
fields: [before](../artifacts/beta-polish-local/timetable-current/profile-details-before.jpg)
and [after](../artifacts/beta-polish-local/timetable-current/profile-details-after.jpg).
The Name placeholder was confirmed in the DOM while the populated field was left
intact. Four mounted profile tests and mobile type checking passed. The review
did not save changes or test a native device.

## Staff assignments layout · 16 December 2026

The assigned-access list now groups roles within one inset surface with separators,
retaining their status and scope details. A 393-pixel localhost browser review
used synthetic staff assignments: [before](../artifacts/beta-polish-local/timetable-current/staff-assignments-before.jpg)
and [after](../artifacts/beta-polish-local/timetable-current/staff-assignments-after.jpg).
Seventeen focused staff tests and mobile type checking passed. This was a web
preview; native-device behavior was not verified.

## Campus Builder source imports · 15 December 2026

The isolated Expo web preview on port 8082 imported the public VNIT Nagpur
OpenStreetMap boundary with OpenFreeMap. The resulting draft contained 90 building
shapes, including the editable pieces of two courtyard footprints, 82 roads, 14
ground areas, 9 fixtures and 7 paths. Gemini returned three public-source
suggestions for human review. The demo was saved as a draft in an isolated
institution. See the [VNIT preview screenshot](../artifacts/beta-polish-local/campus-vnit-research-ai-review.png).

A separate authenticated browser check opened the aerial attachment prompt from
a boundary-only result, attached an authorized synthetic overhead image and
continued through the actual upload and live Vertex tracing. The editor received
editable roofs, road and path geometry, lawn, water, parking and trees. The trace was left in the editor without publishing. The HTML shape importer
accepted a concave CSS polygon and rejected unsupported markup with HTTP 400.
See the [aerial test screenshot](../artifacts/beta-polish-local/campus-aerial-and-markup-editor.png)
and [test receipt](../artifacts/beta-polish-local/campus-aerial-and-markup.json).

Backend build, Simulation conformance, 37 focused backend tests, mobile
type checking and seven mobile policy/assistance tests passed. The VNIT browser
test used public vector data and VNIT sources. It did not use VNIT satellite
imagery. Survey accuracy, geographic alignment between the aerial draft and
vector import, and native-device behavior were not verified. Simulation continues
to use synthetic or captured inputs without Live AI or network lookup.

The follow-up marked-area browser check used the same public VNIT boundary.
The default vector import reported eight source-named features and 85 building
groups with unknown floor counts. The result opened the aerial attachment
directly and returned to the same draft when closed. A second submission opted
into public research. This local preview had reached its AI allowance, so the
app retained the map and showed research as unavailable. The saved draft
retained the source summary. A focused provider test verifies the subsequent
limit-specific status. The final browser retry hit the fixture account's
hourly map-import limit before the public-source request was admitted. This run
did not obtain new live research suggestions. The earlier live research and
current stubbed research success test are separate evidence.

See the [source evidence receipt](../artifacts/beta-polish-local/campus-vnit-source-evidence.json)
and [marked-area result](../artifacts/beta-polish-local/campus-vnit-source-evidence-generated.png).
The latest focused checks include 73 backend tests across source adapters and
isolated Live/Simulation, 18 mobile tests, mobile type checking, backend build
and Simulation conformance. Exact OSM metadata enrichment uses a
deployment-configured Overpass endpoint. The local preview did not exercise a
successful live Overpass enrichment. Native devices were not tested.

The image-format follow-up exercised the attachment picker and tracing canvas on
8082 with a synthetic PNG carrying a generic browser MIME type, a
single-page TIFF carrying no MIME type, JPEG, and WebP. Each returned an exact
file-integrity receipt. The browser loaded the TIFF as PNG and left the saved
boundary unchanged. The browser run used manual tracing. An isolated Live
integration test confirmed the existing AI adapter receives the normalized PNG.
The Simulation branch test verified local TIFF conversion, exact replay and
manual tracing with no provider calls or cross-world writes.

See the [browser receipt](../artifacts/beta-polish-local/campus-aerial-image-formats.json)
and [TIFF on the tracing canvas](../artifacts/beta-polish-local/campus-aerial-image-formats-tiff-canvas.png).
Backend build, Simulation conformance, 76 focused backend tests, mobile type
checking and 28 focused mobile tests passed. A separate isolated localhost run
sent the normalized PNG from a TIFF upload to live Vertex. The editor received
building, grass, water, road, parking and tree features. The draft was not
published. [Live TIFF tracing receipt](../artifacts/beta-polish-local/campus-aerial-tiff-live-ai.json)

Signed iOS release build 40 replaced build 30 in place on an iPhone 15. CoreDevice
verified the installed build and launched it after the owner trusted the renewed
development profile. iPhone Mirroring showed the sign-in screen after rollout.
Authenticated image selection and upload on the phone remain open at sign-in.
[Physical installation receipt](../artifacts/beta-polish-local/iphone-build-40-installation.json)

On 16 December, the current local Expo source was built as signed iOS build 41
and installed in place over build 40 on the same iPhone 15. CoreDevice reported
build 41 installed and accepted a launch request. The signature and 1,282 Expo
native imports passed verification. The app is configured for the existing
hosted app2 API; this installation did not deploy the local backend or change the
localhost 8082 preview. The physical screen and an authenticated workflow were
not observed in this check. The development profile expires on 22 December 2026
at 11:05 UTC. [Installation receipt](../artifacts/beta-polish-local/iphone-build-41-installation.json)

Build 42 subsequently replaced build 41 on the same iPhone, incorporating the
next local UI fixes. Its install command reported a connection interruption;
after reconnecting, CoreDevice confirmed build 42 installed and accepted its
launch request. Signature and 1,282 Expo native imports passed. The same hosted
app2 API and development-profile expiry apply; the physical screen and an
authenticated workflow were not observed. No backend was deployed.
[Installation receipt](../artifacts/beta-polish-local/iphone-build-42-installation.json)

App2 serves release `b2796db15a5d` at 100% traffic. The exact GitHub Actions run
passed all 348 isolated PostgreSQL cases, mobile and release-guard checks, the
web export, the one-attempt migration, and candidate and public delivery smoke
checks. A fresh public read confirmed the exact SHA and ready database and event
services. The hosted aerial AI window expired on 4 December and was not renewed
in this deployment. The isolated localhost Vertex run is the evidence for live
TIFF tracing. [App2 deployment receipt](../artifacts/beta-polish-local/campus-image-formats-app2-release.json)

<a id="documentation-recovery"></a>

## Documentation recovery

The original 161 documents and six QA JSON receipts are recoverable on this development host from
`/Volumes/MacSSD/Archives/ThatCampus/documentation-20261029-3bbf68b2/documents-before-cleanup.tar.gz`;
the adjacent `manifest.json` records their exact paths and hashes. This archive is
historical provenance, not another active specification.

The cleanup retired 96 obsolete documents after merging unique requirements into
their current owners. Six raw JSON receipts moved byte-for-byte to
[historical evidence](../artifacts/documentation-history-20261029/). The retained
surface is 66 maintained documents; a new Native Calendar receipt created by
concurrent work brings the observed count to 67. That active work was not deleted.
Licences and required operational text files remain. The cleanup checked local
links/anchors, archive integrity and relocated receipt hashes; it did not rerun
product suites. `cleanup-manifest.json` beside the recovery archive records exact
retirements and replacement owners.

## Evidence rules

### Assistant

The current Assistant uses owning APIs through a single conversation in compact,
fullscreen and split. Test authenticated Chat with the relevant workspace unopened.
Use the actual owning API or isolated local fixture to verify the reported result.
An exact in-chat review must leave the business record unchanged until confirmation.
Exercise Stop before dispatch, an already-claimed outcome, lost/duplicate responses,
expired or foreign forms, true authority loss and attempts to use earlier app-control
requests. Verify that ordinary app operations still work in their selected world.
Test explicit navigation from a different workspace and verify the destination in
the visible router. Check ambiguity, current scope, Stop, retained drafts and
passive owner reads separately from the Assistant's chat response.

The current Chromium check used a production Expo web export and an authenticated
synthetic campus on PostgreSQL 17. Mini and expanded shared the unsent draft and
offered only conversation controls. From Today, the Assistant asked for a Calendar
title in A2UI v2. Continue prepared a separate exact approval with zero owning
records. Confirm created one record and rendered its receipt. The composer
returned to ready and the workspace stayed on Today. The model used the real
Ollama transport with controlled responses. [Browser receipt](../artifacts/assistant-chat-cutover/browser.json)

The current iPhone 16 Pro simulator on iOS 18.4 authenticated against the same
isolated API. XCTest opened mini from Today, kept the unsent question through
expansion, sent one message, rendered the controlled reply and collapsed back to
Today. Both presentations offered the same conversation controls. Native A2UI
approval and Android runtime checks remain open for this cutover.
[Simulator receipt](../artifacts/assistant-chat-cutover/iphone.json)

In a separate authenticated loopback check, live Vertex answered a general
question and fetched a published synthetic Assignment with its workspace unopened.
Both answers matched current authenticated readback and left the underlying record
unchanged. The two samples settled in 28.3 and 6.6 seconds. Token counting took
20.8 seconds on the slow general sample. Production latency and performance
changes require separate measurement.
[Vertex receipt](../artifacts/assistant-chat-cutover/vertex.json)

The focused PostgreSQL run passed 65 cases across 13 suites. It covered old
request rejection, unconfirmed and recorded history, Stop versus API dispatch,
source visibility, A2UI expiry and retry, and exact Calendar, Diary, Assignment,
Facilities, Reports, Resources and Accommodation operations. The selected-world
class practice check verified manual publication, completion and private notes
with unchanged Live and sibling records. The Assistant rejected selected-world
requests before reaching Live. Backend fast tests passed 607 cases. Expo passed
2,087 mobile tests and web, iOS and Android production exports. The deployment
guards passed 38 checks. Backend build, both TypeScript checks, focused lint
and Simulation conformance revision 286 passed. The disposable databases and
services were removed. Production and physical-device acceptance remain open.

The AI SDK Core provider pilot is a separate backend change. The OpenAI Responses,
Anthropic Messages and OpenAI-compatible Chat Completions adapters use the SDK.
Fixture coverage includes provider-specific tool schema translation, call/result
correlation, malformed responses, output limits, refusals and redacted provider
failures. The final provider suite passed all 65 cases. Fast backend tests passed
607 cases. The focused run passed 125 cases across five suites with a
disposable PostgreSQL 17 database, including 65 provider fixture cases, 45
contract cases, eight Chat runtime cases, six Stop/dispatch cases and one
Assistant controller test. The latter used the SDK against a controlled loopback
model endpoint and exercised exact Calendar review, one owning API write and
idempotent receipt recovery. A follow-up on the final joined case verified that
selected Simulation was refused before any provider request, gateway dispatch or
run persistence. That follow-up passed 31 cases across the joined, structured
input and native transport suites. These test sets overlap. The disposable database
was dropped with zero clients. [Provider fixtures](../backend/test/agent-providers.test.ts),
[joined Calendar and Simulation test](../backend/test/agent-ai-sdk-review.integration.test.ts)

The backend TypeScript build passed with output staged outside the workspace.
Full backend typecheck and scoped lint passed. The Simulation fingerprint audit
reported the expected platform runtime source change and zero boundary errors.
Simulation conformance was resealed and verified at revision 287. The Vertex and
UI receipts above predate the pilot. Live inference on the SDK adapters,
first-response benchmarks, client streaming, browser/device checks and deployment
acceptance remain open for the pilot.

The first-turn form increment passed 94 focused cases across six backend suites
and all 607 fast backend tests. The focused suites covered negotiated form
discovery, ordinary and stale approval flows, Stop, Simulation refusal, and the
shared Vertex client with exact pre-generation reservation. Backend typecheck,
scoped lint, staged build and Simulation conformance revision 288 passed.

In the joined live Vertex smoke, the local Assistant controller and owning
Calendar API used Gemini 3.1 Flash-Lite and disposable PostgreSQL 17. Advice
settled in 4.21 seconds. The publication and month-selection forms took 2.29 and
2.84 seconds, one generation each. Submitted publication details reached exact
review in 0.24 seconds with zero further generations and zero writes. Explicit
confirmation published one synthetic date, and retry returned its receipt.
The subsequent Calendar read found that date through the owning API. An
exploratory request for a date range fell outside the existing month form and
opened no form. These are isolated observations, with production latency and
device validation still open. The fixture database was dropped with zero
clients. [Live timing and outcome receipt](../artifacts/assistant-chat-cutover/vertex-first-turn-forms.json)

The capability-scoped skills increment passed 609 fast backend cases and 33
focused cases across five suites on disposable PostgreSQL 17. Contract tests
covered exact tool prerequisites, a maximum of three skills per call, and one
placement per skill. The Assistant runner used a controlled model and owning
API fixtures to verify that late discovery adds relevant attendance guidance and
that learner timetable calls omit staff attendance and principal analysis
guidance. All 10 runtime cases passed on the final rerun. The disposable database
was dropped with zero clients. [Contract fixtures](../backend/test/agent-contracts.test.ts),
[Assistant runner fixtures](../backend/test/agent-chat-runtime.integration.test.ts)

Backend typecheck, scoped lint and staged build passed. The Simulation audit
reported zero boundary errors and verified conformance revision 290. The earlier
rendered-device receipts predate this increment. Browser, iPhone and deployment
verification remain open for this increment.

A paired live Vertex check compared the current skill guidance with the preceding
implementation reconstructed in a temporary source copy. Both used Gemini 3.1
Flash-Lite, fresh synthetic conversations, the same owning API paths, and two
phrasings each of five tasks. The new version loaded attendance guidance after
discovery twice and supplied no staff guidance on either student timetable
request. Within the 48-second observation window, the baseline passed 7 of 10
trials and the current version passed 6 of 10. Across the five pairs that passed
on both versions, median backend completion was 5.0 and 11.4 seconds respectively.
Current Assignment submission passed both runs with one exact approved write
per run. The baseline passed one. Vertex phase failures and the fixture allowance
limited the guardian runs. None staged or executed a guardian action. The fixture
was dropped with zero clients. The check establishes narrower guidance exposure
and records observed task outcomes. Production latency and repeatability remain
open. [Paired live-model receipt](../artifacts/assistant-chat-cutover/vertex-skill-comparison.json)

The historical latency trial tested bounded local Vertex waits and
feature-specific result formatters. It recorded 3.152 seconds for a direct
Calendar list and 238 ms for a Calendar form result when those formatters
skipped a model answer. The Calendar and personal timetable formatters and
their response switch were removed. The validated A2UI read form still calls
the owning API and uses the shared read summary path. These historical direct
presentation timings do not describe the current path.

In that trial's 16.419-second Calendar comparison, the first generation took
8.164 seconds to select the Calendar read and the second took 7.721 seconds to
answer from its result. Both succeeded on their first attempt. Token counting
took 344 ms, allowance reservations took 8 ms, and the remaining 182 ms covered
unmeasured work including app orchestration, the Calendar API and observation
polling. The receipt measures elapsed Vertex request time without distinguishing
network transit, provider queueing and model work inside it. Two other runs of
the same analytical prompt completed in 3.928 seconds and 25.507 seconds. The
slowest waited through a first-attempt generation timeout. Separately, a
controlled transport stall was interrupted at 12.0 seconds and the real Vertex
retry completed the advice turn in 16.7 seconds overall. The fixture kept its
synthetic domain rows unchanged and was dropped with zero active clients.
Production and device timing remain open.
[Historical live timing receipt](../artifacts/assistant-chat-cutover/vertex-latency-guard-and-read-path.json)

At the formatter trial's revision 292, 609 fast backend cases, 73 provider
cases, 34 PostgreSQL cases and 134 mobile Assistant source cases passed. Scoped
backend lint, typecheck, the staged build and Simulation conformance passed.
These totals validate the historical revision.

On the shared read path, the 609 fast backend cases and 34 isolated PostgreSQL
cases passed. The integration runs verified that Calendar and timetable results
reach the model, an accepted A2UI read has no effect tools, a late read cannot
add evidence after Stop, and exact approval still gates the domain write.
Scoped lint, typecheck, staged build and Simulation conformance revision 294
passed. Live Vertex Flash-Lite completed the same synthetic Calendar list in
21.204 seconds after a generation timeout and retry. The comparison failed in
26.104 seconds after both attempts at the first generation timed out before
the Calendar read. Neither trial sent a write. The fixture was dropped with
zero clients. These live samples do not establish a latency improvement.
[Earlier shared-read timing receipt](../artifacts/assistant-chat-cutover/vertex-shared-read-smoke.json)

The parallel-read increment passed 609 fast backend cases, 79 provider,
readiness and timeout cases, and 39 isolated PostgreSQL cases. The five new
runner cases prove dispatch overlap, result and evidence correlation when reads
finish in reverse, isolation of one denied read, cross-worker Stop, dependent
reads remaining serial, and a mixed batch retaining exact review. A synthetic
live Vertex Flash-Lite turn requested both Calendar reads in one model response.
The read batch took 23 ms and the turn completed in 4.754 seconds with two
successful generations and both verified sources. The fixture domain rows
remained unchanged and its database was dropped with zero clients.
[Live parallel-read receipt](../artifacts/assistant-chat-cutover/vertex-parallel-read-smoke.json)

The direct Vertex diagnostic confirmed the sampled Flash-Lite path sends Low.
Five Low requests produced three completions in 0.932–1.964 seconds and two
14-second timeouts. Five Minimal requests produced four completions in
1.793–13.980 seconds and one 14-second timeout. The requests used synthetic
inputs without the application database or API execution. A correct 37-token
Minimal answer took 13.980 seconds. Warm pre-fetch SDK time and post-header
response handling were each at most five milliseconds on completed requests.
Google Cloud Monitoring independently reported 42 Standard/shared invocation
latency observations in a single project-wide hour, with the median in a
1.225–1.470-second histogram bucket and the 95th percentile in a
22.645–27.174-second bucket. Those aggregates cover project-wide traffic.
The two measurements cover total invocation or round-trip time. The sample
supports retaining the current thinking setting pending a larger evaluation.
[Direct Vertex and Cloud Monitoring receipt](../artifacts/assistant-chat-cutover/vertex-thinking-latency-probe.json)

Scoped backend lint, typecheck, staged build and Simulation conformance
revision 295 passed. The Assistant remains Live-only. The existing
selected-world isolation fixture passed with no change to Simulation
capabilities. OpenAI Responses, Anthropic and compatible provider proposal
flags were verified through HTTP fixtures. Physical device, production and
live non-Vertex verification remain open.

### Assistant screen navigation

Navigation protocol `1` adds a negotiated public view key and a permission-
filtered navigation outcome to the existing Assistant conversation. The key is
a hint about the focused workspace. It carries no record IDs or values. Exact
explicit requests can open an eligible destination through the existing Expo
router. An ambiguous match requires a user selection. Chat effects still use
the owning APIs and exact review. See the [Assistant contract](blueprint/SCHOOL_AGENT.md#screen-context-and-navigation).

The final checks passed 2,101 mobile cases, 609 fast backend cases and 51
isolated PostgreSQL Assistant integration cases, including all 12 navigation
cases. A separate 17-case fixture and PostgreSQL selection checked discovery,
passive activity projection and authenticated Teaching Session HTTP. The
mounted Assistant and router fixtures covered Stop, background/focus changes,
recovery and retained drafts. The PostgreSQL suite covered source permission
loss, wrong session, ambiguity and cancellation. Explicit passive Teaching
Session reads left registers unchanged. Backend and mobile type checks, shared
navigation contract type checking, scoped backend lint, backend compilation,
Expo web/iOS/Android exports and Simulation conformance revision 298 passed.

An isolated signed-in Chrome run used the compiled AppModule and Expo web
export. From Today, compact chat opened Calendar and Virtual Campus. Fullscreen
chat then opened Notifications. The requests carried the current public view
keys, and Virtual Campus left its draft editor closed. The workspace loaded
through its passive projection with zero domain write requests or model
generations. Campus date, layout and attendance-register counts stayed unchanged.
The synthetic fixture database was dropped with zero connected clients.
[Browser receipt](../artifacts/assistant-chat-cutover/screen-navigation-browser.json)

The Assistant remains Live-only. The isolated backend refusal test checks
Simulation before workspace lookup. Dynamic records
without an authorized discovery link, protected Care detail, editor/action
launchers and occurrence routes requiring register initialization remain outside
automatic navigation. Coverage is based on the reachable workspace catalogue,
and the browser run exercises representative screens.

Conversational navigation uses the same wire protocol. The mounted mobile and
isolated backend regressions cover a natural follow-up, an explanation with a
screen suggestion, privacy of Today and Work labels, stale or forged intent and
keys, draft preservation and Stop before a staged destination is published.
The full mobile suite passed 2,103 cases. The fast backend suite passed 609
cases. The focused backend selection passed 65 cases, including 19 navigation
cases and the existing Chat, approval and recovery paths. Type checking, scoped
backend lint, backend compilation and Simulation conformance revision 302
passed.

In Chrome against the compiled AppModule, an explanation with a link stayed on
Today. “Yes, let’s look at that together” opened Virtual Campus. A compound
open-and-explain request then opened Calendar. The tested domain row counts
stayed unchanged and no domain write request was sent. The model decisions in
this run came from a loopback HTTP fixture.
[Conversational browser receipt](../artifacts/assistant-chat-cutover/conversational-navigation-fixture.json)

The same signed-in Chrome flow passed with live Vertex Gemini 3.1 Flash-Lite
and isolated synthetic campus data. The explanation offered a link in 8.740 s.
The follow-up moved to Virtual Campus in 17.934 s, and the compound question
opened Calendar in 10.264 s. The fixture confirmed a rendered destination and
checked that all sampled domain rows stayed unchanged. These three observations
are a functional check and do not establish a latency target. Physical device,
simulator and production execution were outside the check.
[Live conversational browser receipt](../artifacts/assistant-chat-cutover/conversational-navigation-vertex.json)

### Assistant API coverage

The app2 release `d1385ff` and current workspace contain 281 registrations
across 27 domains. The catalogue contains 146 reads, 122
reviewed writes, three monitored writes and ten human handoffs. Thirty-three
reads are internal review or receipt sources. The model can discover up to 238
API capabilities across roles. Release `d1385ff` verifies 123 effect-free reads,
including 90 discoverable reads. The overview fix adds one verified discoverable
read without changing the route count.
The current frontend/owner comparison finds exact method-and-route overlap for
181 of 571 first-party owning routes traced from Expo. Release `0d0693c`
matched 177.
The count measures route shapes. A shared path can cover multiple permission
checks or request-body variants. The inventory records unresolved call sites,
internal sources, manual boundaries and effective authority separately.
[Endpoint inventory](../artifacts/assistant-chat-cutover/api-contract-inventory/frontend-endpoints.csv) ·
[Assistant tools](../artifacts/assistant-chat-cutover/api-contract-inventory/assistant-tools.csv) ·
[Machine-readable comparisons](../artifacts/assistant-chat-cutover/api-contract-inventory/contract-details.json)

The [earlier probe](../artifacts/assistant-chat-cutover/api-coverage-audit.json)
recorded suppressed results and reviews when the People lookup source was
unverified. The increment verifies that source, adds canonical person and group
search and exact corrections, verifies scoped fee and departure reads, and
replaces legacy Chat reads with exact selected-campus/learner projections.
A terminal effect whose record has moved out of an earlier search can retain a
minimal receipt only when the exact owning source and current authority can
still be rechecked. Unverified answers and unrelated evidence stay withheld.
Edited message content is withheld even if its message ID still exists. Old
pending text sends with no exact recipient proof are marked stale rather than
replayed. The new review captures current recipients, reply, and owning-side
revision. Existing conduct and delivery rules still apply.

| Area | Current Assistant coverage | Main remaining coverage |
| --- | --- | --- |
| Calendar, timetable and teaching | Campus dates and exact publication review, daily plans, staff month/year teaching summaries, session details, reviewed preparation, explicit coverage report and text/link material | Remaining combined Calendar sources, binary teaching resources, linking class or offering work and additional planning variants. [Academic bindings](../backend/src/agent/academic-parity-catalogue.ts) |
| Attendance | Recorded activity attendance, passive class and course register discovery and history, reviewed marking, submission, finalization and reopening of saved registers. The current release adds exact first marks for published generic roll-call activities and courses. | First-mark paths for legacy academic registers and event/exam-specific owners, plus offline reconciliation. Staff supply observed marks. [Attendance bindings](../backend/src/agent/attendance-parity-catalogue.ts) |
| Assignments and Diary | Published work, learner drafts and submissions, class and course staff authoring and publication, exact attempt feedback and reviewer handover, homework flags and private Diary notes | Binary attachments, learning offering setup and elective changes. Numerical marking belongs to Assessments. [Assignment bindings](../backend/src/agent/assignment-parity-catalogue.ts) |
| Assessments and Reports | Scoped dates and readiness, published self results and progress across class and course, assessment drafts, reviewed marks and eligible course-learner remarks | Sitting amendments, grading-policy tools, remaining staff and family source variants and live provider acceptance for assessment creation. Physical exam observations stay human-owned. [Results and Reports bindings](../backend/src/agent/results-reports-parity-catalogue.ts) |
| People and enrollment | Directory, reviewed name/contact corrections, exact new learner intake and attachment of an existing person, current class move, withdrawal and transfer, participation group creation and bounded dated membership changes | Bulk import, term promotion, hierarchy moves, large roster replacements and canonical-only Chat identities for accounts outside existing eligibility. Account and guardian authority stay with humans. [Enrollment and group bindings](../backend/src/agent/enrollment-parity-catalogue.ts) |
| Staff, leave and Work | Staff workspace and reviewed leave, coverage and responsibility responses, exact passive staff Work projection | Wider cross-role inbox, native authorization-sensitive leave scheduling and reviewer routing, onboarding and balances. Guardian consent stays in the app. [Staff review APIs](../backend/src/staff-operations/staff-operations.controller.ts) |
| Messaging, Updates and notifications | Scoped messages, recipients and policy, exact reviewed text send, Update draft creation/editing, recipient-bound publication, cancellation and notification mark-read | Conversation edits, recipient acknowledgements/responses, assisted physical delivery, and files. Safeguarding remains human-owned. [Communications bindings](../backend/src/agent/communications-parity-catalogue.ts) |
| Fees | Verified balances/receipts, selected-learner payment plans, reviewed requests/withdrawals and named Finance decisions, single posted charge corrections | Bulk charge collections and corrections, recorded receipt replacements, cross-role person accounts and remaining settlement workflows. A correction records no refund. [Finance bindings](../backend/src/agent/finance-parity-catalogue.ts) · [Charge correction](../backend/src/agent/finance-correction-catalogue.ts) |
| Facilities and Virtual Campus | Scoped repair search and progress, reviewed repair report and progress updates, campus directory and reviewed workspace creation. The current release adds exact acceptance of an assigned repair and owning receipt reconciliation. | Repair assignment and formal verification, richer map and place sources and layout handling. Physical inspection and external access stay with owners. [Operations bindings](../backend/src/agent/operations-parity-catalogue.ts) |
| Resources, Dining and Accommodation | Managed loans, due-time changes and private borrowing question replies and resolution, Dining plan/session reads and reviewed dated menu changes, managed room/place reads and existing resident tools. The current release adds one-time Dining draft creation through exact service, operator and place choices. | Resources issue/return/custody, weekly Dining plan editing and serving records, Accommodation placement, move, setup and custody. [Dining bindings](../backend/src/agent/dining-parity-catalogue.ts) · [Borrowing bindings](../backend/src/agent/resource-loan-question.ts) |
| Departure, Gate and Events | Scoped departure and journey projections, including campus-filtered staff rides and active learner scope, existing reviewed scheduling and event operations. The current release adds scoped visit plan list and detail from the two owning Expo APIs. | Route and visit setup, remaining planning operations and event checklist writes. Checklist items lack a trusted classification for separating preparation from sensitive declarations. Live coordinates, identity proof, physical handover and safety decisions remain with humans. [Departure projections](../backend/src/agent/departure-parity-projections.ts) · [Visit bindings](../backend/src/agent/visit-planning-capabilities.ts) |
| Account, policy and setup | Published policy read and separate Assistant memory controls | Ordinary profile and setup work remains partial. Authentication, MFA, consent, policy acknowledgement, safeguarding and authority decisions remain human-owned. [Assistant contract](blueprint/SCHOOL_AGENT.md#domain-authority-and-effects) |

The earlier isolated Assistant and contract selection passed 151 cases across
13 files with one opt-in case excluded from the ordinary suite. The fast backend
suite passed 610 cases and the mobile suite passed 2,103. Backend and mobile
type checks, staged backend compilation, scoped lint, Expo web export and
the Simulation conformance lock check at revision 306 also passed. The
Assignment owner checks verified class and course work and reviewer handover.
The Attendance selection included 31 owner cases with the captured-world tests
enabled. People passed the guarded enrollment and existing profile/group COW
checks. The separate opt-in Notices check passed approved publication and exact
replay in one captured world. People and Notices checks verified unchanged
Live and sibling records. The Assistant remains Live-only.
Ordinary message sends, Update publication and participation group changes can keep
using their existing parameters. The owner checks the additional source
commitments only when the guarded requests supply them.

The earlier signed-in Chrome check with live Vertex prepared the exact canonical People name
correction in 8.812 s against a synthetic campus. The source revision stayed
unchanged until the in-chat confirmation. The existing People API advanced it
once, and Chrome showed the recorded receipt 576 ms after the confirmation.
This live check covers one completed path. The other new bindings were tested
with isolated fixtures or inspected in source. Device and production checks
were outside this increment.
[Live People review and receipt](../artifacts/assistant-chat-cutover/people-parity-vertex-browser.json)

The current Expo web build and compiled local API passed a signed-in Chrome
publication with live Vertex Gemini 3.1 Flash-Lite. The exact saved Dining
menu stayed a draft until its in-chat confirmation, advanced one revision
through the owning API and displayed the recorded receipt. Serving data stayed
unchanged. Review appeared in 42.413 seconds and the receipt appeared 19.057
seconds after confirmation. This sample establishes function without meeting
a latency target. Earlier menu-review wording produced a text follow-up in
the browser. Physical devices and production were outside this verification.
[Live Dining review and receipt](../artifacts/assistant-chat-cutover/dining-publication-vertex-browser.json)

The subsequent local increment passed 35 isolated Assistant/Attendance owner
tests with three opt-in cases excluded from the ordinary selection. Its separate
COW owner test verified passive opening, run-local first marks and ordinary
submission with unchanged Live and sibling records. The Dining selection passed
14 isolated tests, and two existing Dining COW owner cases passed separately.
Visit planning passed 76 focused cases across the guarded Assistant, native
transport, contracts and existing Gate owner, with the optional native Visit
COW case passing separately. Facilities acceptance and receipt recovery passed
71 isolated PostgreSQL cases with the two-connection application pool, including
the original Stop/dispatch cases and both queued A2UI race orders. Two native
Facilities COW cases passed separately. The local backend fast suite passed 610 cases,
type checking passed and Simulation conformance seal 312 verified. The new
Assistant bindings remain Live-only. Existing native Simulation owners retain
their isolated paths. [Visit integration](../backend/test/agent-visit-planning.integration.test.ts) · [Facilities integration](../backend/test/agent-facilities-acceptance.integration.test.ts)

On release candidate `d1385ff`, local Gemini 3.1 Flash-Lite selected the new
Visit read from a natural request and answered from the authorized Gate API.
The isolated run matched the saved destination and planned party size in 4.915
seconds, retained bounded evidence, and created no action or domain write. The
first attempt hit a test registry that incorrectly rejected Live. The corrected
run used the actual data-plane registry. Hosted or device acceptance of these
workflows and live-model checks of the three other additions remain open.
[Live-model Visit evidence](../artifacts/assistant-chat-cutover/visit-planning-vertex-d1385ff.json)

A second isolated Visit turn used the deployed model, Gemini 3.8 Flash, and
the deployed Vertex project. It completed the guarded Gate list and detail
reads with source evidence in 12.599 seconds across three first-attempt model
generations. The local test did not use the hosted service identity or the
owner's production conversation. [Gemini 3.8 Flash evidence](../artifacts/assistant-chat-cutover/visit-planning-vertex-flash38-d1385ff.json)

The live incident review found a completed Gemini 3.8 Flash run whose sole
campus overview source had no verified passive binding. The app withheld the
stored answer during delivery. The fix adds a versioned, read-only campus
summary through the School owner and rechecks the original authorized date.
The exact candidate passed 17 isolated PostgreSQL cases for delivery, privacy
and A2UI. The successful live-model overview took 39.679 seconds in a bounded
fixture, which refused two unrelated owner routes and retried one provider
timeout. Two earlier live attempts did not verify overview delivery. The
successful run preserved its synthetic source records and emitted no action.
[Overview integration](../backend/test/agent-principal-overview.integration.test.ts) · [Live-model overview attempts](../artifacts/assistant-chat-cutover/principal-overview-vertex-6edff86.json)

The project returned HTTP 429 on three Gemini 4 Hydrogen generation probes.
Gemini 4 Neon returned HTTP 403 requiring eligible paid billing. The inactive
local Hydrogen adapter passed 87 provider/readiness/deadline tests and 25
isolated database tests. The baseline and SDK-upgrade check each had the same
four optional floor-plan fixture failures. No new cloud model was activated.
Live Hydrogen tool and device checks remain open.

On 4 December Xcode signed release build 30 for the wired iPhone 15 with a
renewed profile. The signed JavaScript bundle matches the verified app2 release
bundle. Build 30 replaced build 29 in place. After the owner trusted the profile
and opened ThatCampus, CoreDevice observed the installed executable running.
Authenticated feature checks remain open. [Installation and launch evidence](../artifacts/assistant-chat-cutover/iphone-build-30-installed.json)

Earlier browser, simulator, Vertex and installation receipts are retained as
[historical evidence](../artifacts/assistant-workspace-ui/). They describe their
original versions. The former mounted route and task inventory is historical.

The [phone-only navigation research brief](blueprint/CAMPUS_VISUAL_SCENES.md#research-problem-and-completion-goal)
and [receipt](../artifacts/indoor-navigation-planning-20261030/research-brief.json)
define a target and planned experiments, not a measured positioning result.
Ordinary-worker phone-only mapping, camera-free visitor localization below1metre,
independent real-site truth and held-out-device/venue replication remain unproven.
Desk research, component datasets and simulated walks cannot close those gates.

The [venue-generality source audit](../artifacts/venue-generality-audit-20261030/review.json)
records exact source lines/hashes, four test commands and 121 passing existing
unit/policy/schema checks. [Pure-function probes](../artifacts/venue-generality-audit-20261030/policy-probes.json)
reproduce company “Other” becoming School, a repairs-only self scope becoming
“My learning,” and education-based Assistant perspectives; they also confirm a
nonacademic training plan accepts no class or term. Private workspace creation,
generic people/visits/activities and topology are reusable, but official onboarding,
capability contributions, catalogues and public map audiences retain material
noneducation gaps. This is a source audit with no application/service/database
change, no rendered mall journey and no new Live/Simulation or production
acceptance. Inspected database integration assertions were not rerun or counted.

Owner decision, 29 October 2026: React Native/Expo is the sole frontend under
active development for browser, iPhone, iPad and Android. New features and fixes
are implemented once there; the old React/Vite implementation is frozen
reference/rollback only. The bounded 129-route source-port audit and its identified
missing-port implementations are complete; the owner's retirement review still
requires functional browser/simulator/emulator evidence, actual data links/history,
recovery and rollback. At that decision, physical devices were unavailable and
were explicitly excluded as an old-web retirement prerequisite.
Record hardware-only behavior as untested, without claiming hardware or
store/distribution readiness.

Owner polish direction, 30 October: use iOS rendered checks for the current shared
UI iteration. Keep source/type and relevant logic checks; perform deferred Android
and browser visual/interaction review together before release. This does not mark
those platforms accepted or waive domain, Simulation, recovery or release gates.

The initial [physical iPhone installation receipt](../artifacts/iphone-install-20261031/installation-verification.json)
records a development-signed Release build installed and opened on the owner's
iPhone15/iOS27.2. The actual sign-in screen was observed through Device Hub.
Strict deep signature verification and all1282 inspected Expo ABI imports pass;
682 source checkpoint files remained unchanged. JavaScript/assets and the current
HTTPS review API origin are embedded, so Metro is not required to open this app.
The owner enabled Developer Mode and trusted the profile. Its expiry is
7November2026; that earlier Mac-hosted API/tunnel had to remain running. Current
app2 acceptance is recorded in [Isolated app2 deployment](#isolated-app2-deployment). This is bounded
hardware install/launch evidence. The later
[physical sign-in receipt](../artifacts/iphone-login-testflight-20261031/status.json)
records the owner entering the secure password after the agent entered the IIITA
email; the agent then observed the authenticated Aaranya Today and More screens
and opened Virtual campus. Login/session and all five campus read requests returned
200; see the [HTTP completions](../artifacts/iphone-login-testflight-20261031/physical-native-request-results.json).
Subsequent physical checks show the
[campus overview](../artifacts/iphone-login-testflight-20261031/iphone15-campus-overview.png),
Administration Building's two floors and 119 mapped resources, Ground floor,
Academic registry and its exact computer `AIT-INT-ADM-F0-R04-COMPUTER01` with
[recorded Available status](../artifacts/iphone-login-testflight-20261031/iphone15-resource-status.png).
That status is a DT record, not an independent physical inspection. A subsequent
[installed Release](../artifacts/iphone-bottom-cropping-20261031/device-install.json)
shows the [released Areas list end](../artifacts/iphone-bottom-cropping-20261031/iphone15-areas-end.png)
clearing the dock, a [larger floor map](../artifacts/iphone-bottom-cropping-20261031/iphone15-floor-after.png)
and readable local focus. The custom sheet's
[additional inset correction](../artifacts/iphone-bottom-cropping-20261031/campus-panel-insets.json)
is now in the final [installed replacement](../artifacts/iphone-bottom-cropping-20261031/device-install-final.json),
which passed strict signing and [Expo ABI checks](../artifacts/iphone-bottom-cropping-20261031/ios-expo-abi-final.json)
with [all682 checkpoint sources unchanged during the build](../artifacts/iphone-bottom-cropping-20261031/source-comparison-final.json).
It launched with the existing session retained. Final physical screenshots show
the [building's Ground floor action](../artifacts/iphone-bottom-cropping-20261031/iphone15-panel-dock-after.png)
and [floor Building overview/Map controls](../artifacts/iphone-bottom-cropping-20261031/iphone15-floor-dock-final.png)
above the dock.

After sign-out, the [final sample-campus link](../artifacts/iphone-bottom-cropping-20261031/iphone15-login-bottom-final.png)
is reachable. With the email field's [actual software keyboard](../artifacts/iphone-bottom-cropping-20261031/iphone15-login-keyboard-final.png)
open, Password and Sign in remain visible; interactive drag dismissal restores
the scroll range. Recovery focus/keyboard/dismissal was checked without submitting
a request. Registration's static form was inspected, but secure-keyboard capture
was redacted, so lower-field keyboard layout is not accepted from that capture.
Reset has mounted tests only. Fullscreen destination/report handoff, broader
account/workflow coverage, physical mutations and sustained performance remain
open. The owner requested re-login after these signed-out checks. Repeat-device
build/install commands live in the [mobile guide](../mobile/README.md#connected-iphone).

- Report source checks, native database/API execution, activated runtime, rendered
  browser, simulator and physical-device acceptance separately. A declaration or
  mocked provider is not a real workflow/provider result.
- Bind a result to its source/release, schema, exact selected tests and artifact.
  Older checkpoints remain evidence for their original scope, not the latest app.
  Do not add overlapping suite counts, count skips as passes, or rename a failed
  complete run after a passing focused repair.
- Keep source-owned outcomes, authority, immutable history and exact retries.
  A request, schedule, RSVP, plan or map illustration is not physical evidence;
  a reported payment is not reconciliation and a reported repair is not verification.
- For a material workflow change, verify the same owner and screens in Live and
  a real isolated world, meaningful branch change, unchanged Live/sibling state,
  virtual time, authority, stale/duplicate/unknown replies and correction/recovery.
  Never substitute Live data while the app is amber.
- Record failures and practical limits with the result. Local readiness, builds
  and bounded COW proofs do not establish every capability, hosted operation,
  production capacity or institution/owner approval.

<a id="tests"></a>
<a id="data-and-tests"></a>


The current [area-colour review](../artifacts/native-web-ui-20261029/icon-polish/area-colour-review.json)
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

The current iPhone dock uses Expo NativeTabs/ UIKit, with original coloured glyphs
and a separate prominent Assistant toggle on the tested iOS27 simulator. Compact
Assistant wrappers pass touches through outside the bubble and composer; its
conversation stays pinned while the operating page scrolls or opens an activity.
The [rendered activity with Assistant open](../artifacts/native-web-ui-20261029/profile-polish/native-dock-background-tap.png)
records the resulting screen after a successful background scroll and activity tap;
the owner independently confirmed this interaction. The
[46 focused checks](../artifacts/native-web-ui-20261029/profile-polish/native-dock-tests.log)
and [TypeScript check](../artifacts/native-web-ui-20261029/profile-polish/native-tabs-typecheck.log)
pass. This supersedes the earlier custom iOS dock-selection implementation. Older
iOS prominent-control behavior, iPad regressions, remote Pro availability changes
and the deferred Android/browser interaction pass remain unverified. Explicit iOS
Pro changes guard affected editors before the native tab catalogue can remount.
These bounded UI checks do not establish whole-app or retirement acceptance.
The current [Visit review](../artifacts/native-web-ui-20261029/profile-polish/visit-campus-review.json)
binds visible management/observations/history, the sectioned editor, categorized
complete place choices and the shared visual campus/building/floor/room picker.
The [iPhone overview](../artifacts/native-web-ui-20261029/profile-polish/visit-campus-overview-conflicts.png)
shows yellow published-schedule conflict geometry and Choose entire campus.
The same canonical selection returns to an unsaved form after current Gate
eligibility is rechecked; it is not a reservation. 193 focused frontend checks,
27 real PostgreSQL/COW checks without skips, whole-mobile/backend types and 8
ordinary native Bearer HTTP checks pass. Release209/schema280 retains explicit
campus-or-place destinations and the private account profile API; 24 isolated
profile checks pass, with SMS still disconnected. Existing normal visit/history
and protected worlds are unchanged by activation and this read-only/unsaved tour.
These are bounded source, domain/API and iPhone checks, not a new Android/browser,
rendered Simulation/recovery or retirement acceptance. Full booking/closure
availability is not supplied by the published timetable projection.


The [current In & Out journey review](../artifacts/inout-journey-20261030/review.json)
adds inspectable saved-plan/observation history, explicit revision-bound observed
counts, visible current-plan review during stale-edit recovery, invitation-load
retry and keyboard space for movement entry. 186 focused shared checks and mobile
TypeScript pass. 48 backend checks comprise 19 identity unit cases and 29 actual
PostgreSQL/COW/HTTP cases; the two disposable stores were dropped with zero clients
and the normal API output was unchanged. The iPhone tour opened saved history,
rejected 5,001, reviewed then declined an exit, inspected expired invitations and
kept a draft through destination Back and a declined losing Back before explicitly
discarding only that unsaved test draft. No normal visit/movement/cancellation or
registration-link command was submitted. Real mailbox delivery, native OS share,
rendered visitor account/join and Simulation/process-loss tours remain open; this
is not whole-journey or retirement acceptance. The first broader frontend run's
one missing test-double export is retained alongside the corrected 186/186 receipt.

The [visitor journey review](../artifacts/visitor-journey-20261030/review.json)
supersedes the earlier untested-native-share/join limit only for its bounded
isolated iPhone tour: two verified fixture accounts completed normal sign-in and
explicit self-join to separate own visits; cancellation remained readable and
revocation removed access. Copy feedback and the native Share chooser/dismissal
were observed, with no recipient selected. Replaced/expired link refusal and
unavailable email proof/draft were truthful. Native URL normalization had dropped
fragments; the exact native entry now retains an origin-bound memory nonce before
routing, with a real-hook regression. Returning previews recheck validity and
terminal refusals remove stale details without discarding pending commands.
224 focused shared checks and mobile TypeScript pass. The ordinary isolated API
used a temporary current-source build, one successful fixture seed and two owned
PostgreSQL stores; zero-client cleanup and unchanged normal dist are linked.
The initial fixture reveal failure was a seed/API encryption-configuration mismatch,
resolved by ordinary API link replacement. Failed setup/test receipts remain.
Actual new-account mailbox delivery, multiple visitors on the same link, touch
scroll-to-bottom, cold custom-origin restoration, rendered amber/process-loss and
deferred platform presentation are not accepted. Normal API8000 and Devika's
account were restored; no normal visit command or second-frontend edit occurred.



## Everyday Live workflow verification

This increment uses the current Expo client and a compiled local API with
disposable PostgreSQL 17 fixture data. It does not publish a build or widen
permissions. Device, signed-in interactive browser and production acceptance
remain separate.

| Journey | Observed result |
| --- | --- |
| Sign-in, workspace and notifications | A retained signed-in route opens the campus picker before unscoped Work. An optional preference delay leaves ordinary tabs usable. A temporary refresh retains same-campus Work and Notifications. The mounted screens hide private rows on access loss. Informational acknowledgement failure does not block opening the source. [Routing and shell](../mobile/test/campus-shell-labels.test.ts) · [Mounted recovery](../mobile/test/signed-in-recovery-mounted.test.ts) |
| Safeguarding | The queue returns and counts only the selected campus even with multiple memberships. More than 100 reports remain discoverable by an exact subsequent page and search. The selected campus, current assignment and cursor boundary are checked. [PostgreSQL scope test](../backend/test/chat-current-scope.integration.test.ts) |
| Attendance and Calendar | A demonstrably empty local capture store can use online marking. If earlier captured observations cannot be ruled out, the register offers retry and protects them. Class and course exam reads include overnight overlap and previously scheduled cancellations without disclosing cancelled drafts. [Storage tests](../mobile/test/attendance-offline-policy.test.ts) · [Assessment workflow](../backend/test/academic-offering-cycle.integration.test.ts) |
| Family decisions | Two children receive separate labeled requests. Learners do not receive guardian-only actions. Consent for one child clears only that child, and deadline or authority loss clears the remaining unavailable action. [PostgreSQL family journey](../backend/test/family-event-work.integration.test.ts) · [Mounted labels](../mobile/test/signed-in-recovery-mounted.test.ts) |
| Front desk and host | Compiled HTTP creates a request from the desk, sends the exact action to the host's Work, refuses another user, records the host's decision and shows it to the desk. The observed check-in remains a separate action, and retries recover the decision. [Compiled HTTP and owner tests](../backend/test/gate-visitor-approval.integration.test.ts) |
| Finance and Maintenance | Finance pages and searches authorized exceptions beyond the previous 100-item boundary. The exact view rejects stale access. Maintenance names the current stage and owner and exposes recent closure only after a matching verified receipt. [Finance queue](../backend/test/fee-reviews.integration.test.ts) · [Compiled repair journey](../backend/test/facilities-http.integration.test.ts) |

Full Expo test run passed **2,117** tests. Backend fast passed **610**
tests. The selected backend run passed **93** tests across ten suites, including
the compiled Gate and Facilities HTTP journeys, with one separately configured
Simulation branch case skipped. Both TypeScript checks, targeted backend lint,
the staged backend build and the Expo web, iOS and Android exports passed.
The conformance seal verified at revision **315**. Disposable test databases were
removed.

The Finance index migration adds no rows or provider effects. The same mobile
screens use the selected data plane. Shared compatibility and build checks passed
with the refreshed conformance seal. Simulation behavior was not expanded.
Hardware acceptance, full rendered journeys and legacy uncertain Finance receipt
reconciliation remain open.

## Live screen design verification

The 10 December 2026 pass used the active Expo routes and selected-campus
workspace permissions as the screen inventory. Everyday pages use inset groups
for related rows, shorter labels, and the current state near the owning action.
Safety, legal and independent-review instructions stay next to the decisions
they govern. The design uses the existing ThatCampus theme.

| Screen family | Reviewed and revised | Verification boundary |
| --- | --- | --- |
| Entry, shell and account | Sign-in, Today, Areas, More, Notifications, Profile and shared Area destinations | Signed-in route and navigation checks. Account security, calendar connections, link recovery and pre-enrollment onboarding variants retain their existing acceptance gates. |
| Academics | Calendar, Timetable date controls, Attendance registers, Learning, Assignments, Diary, Assessment results and Reports | Mounted date rollover and scope checks, Assessment result/print authority, and encrypted preparation-list recovery. Calendar now accepts the Dining API's valid zero-page result and still projects verified cancellation warnings. Candidate/incident, report publication/print, assignment upload and attendance-evidence subflows need rendered acceptance. |
| Communication and care | Messages, Updates, Events and the protected Care landing | Mounted Care scope and navigation protection. Report review, event consent, paid/refund and duty variants need fuller role-specific tours. |
| People, administration and finance | Setup, People directory and enrollment, Staff work and leave, Fee ledger and payment reports, Policies and Company review | Mounted enrollment and exact finance review plus local browser enrollment without submission. Import files, provider checkout, organization verification, governance review and Company officer flows need separate runtime evidence. |
| Campus operations | In & Out, Departure, Resources, Facilities, Accommodation and Dining | Mounted exact visitor headings and protected actions. Local browser covers Gate record navigation and operational list states. QR/device interactions, transport handover and specialist editors need separate role and device checks. |
| Other reviewed or paused surfaces | Insights is reviewed at its summary screen. Assistant and Simulation development remain paused. | Virtual Campus follow-up is recorded under [Virtual Campus audit verification](#virtual-campus-audit-verification). |

Local Playwright used a disposable PostgreSQL fixture, compiled HTTP API and
Expo web build on loopback. Browser widths were 390 and 1280 pixels. The local
export copy enabled loopback API access and the application source keeps its
normal origin policy. The browser verified sign-in, Areas to Attendance,
Calendar Month/List and empty Service changes, Gate Records, an existing learner
profile, the enrollment form, a learner's published practice and teacher
Conversations and My leave. Enrollment stopped before submission.
**2,121 mobile tests**, **10 active-route
inventory unit tests**, mobile type checking, the backend build and Expo web,
iOS and Android bundle exports passed. The current Release build installed and
showed the signed-out screen on a clean iPhone 18 Pro simulator running iOS 27.
The simulator used a non-serving test origin, so the Google availability notice
was visible. Signed-in native journeys and physical devices remain unverified.
The required conformance seal refreshed
to revision **317** for shared source and evidence changes. The full active-route
inventory check still reports owner and dependency drift, including untouched
areas. Retirement verification, protected role variants, production and
Git-dependent verification remain open.

## App feedback verification

App feedback is a Live account feature. Use the signed-in workspace's top-bar
feedback button or Profile. The app stores the submitted text and timestamp in
`app_feedback` through the ordinary authenticated, CSRF-protected API. Lost
replies can be retried with the same request ID. An active company operator can
read the paged inbox from Company console → App feedback. Public demo and
Simulation sessions cannot submit feedback. Teaching feedback keeps its existing
owners and routes.

Port 8082 is a local Expo development preview with Fast Refresh and a separate
PostgreSQL fixture for the browser API. It uses synthetic tester and operator
accounts. Apply the migration to an isolated test database and run
[`app-feedback-http.integration.test.ts`](../backend/test/app-feedback-http.integration.test.ts)
against the compiled API to verify authentication, CSRF, input bounds, exact
storage, retry deduplication, and company-only reading. The isolated browser
check exercises both entry points and the company inbox. The production schema
and shared preview were left on their existing release. The browser received a
live source edit and its restoration without a page reload or losing an unsent
field value. The local launch disables Metro's lazy bundles for that check.

## Timetable source access

16 December 2026. On the isolated 8082 preview at 393 px, a synthetic teacher
opened a published occurrence whose source requires planning access. The
restricted planning link no longer leads to a dead end: the participant
register remains available and a plain explanation identifies the planning
boundary. [Previous denial](../artifacts/beta-polish-local/timetable-current/session-planning-denied.jpg) ·
[Occurrence after](../artifacts/beta-polish-local/timetable-current/session-source-after.jpg).
Twenty-six schedule access and authoring tests and the mobile typecheck passed;
no records were changed. The authorized planner route was not visually checked.

## Class practice form

16 December 2026. A synthetic teacher's Add class practice form was visually
checked at 393 px on the isolated 8082 preview. Title and instructions now offer
examples, and the term and subject selectors have visible labels. [Before](../artifacts/beta-polish-local/timetable-current/practice-form-before.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/practice-form-after.jpg).
No draft was saved or practice published. Nineteen mobile learning policy and
command tests, one focused isolated PostgreSQL subtitle/permission test, and
mobile and backend typechecks passed. Ten other class-practice integration
tests were skipped by the focused filter. The backend subtitle formatter fix
is in source but the current local compiled backend needs a safe restart before
it can be visually checked; no production deployment or native-device check is
claimed.

## Care concern form labels

16 December 2026. A synthetic teacher's concern form on the isolated 8082
preview was visually checked at 393 px before and after making the child,
recipient route, source, category, urgency and immediate-safety labels visible.
[Before](../artifacts/beta-polish-local/timetable-current/care-form-unlabeled-before.jpg) ·
[Upper form](../artifacts/beta-polish-local/timetable-current/care-form-labels-upper.jpg) ·
[Lower form](../artifacts/beta-polish-local/timetable-current/care-form-labels-lower.jpg).
Twenty focused Care and Insights tests and the mobile typecheck passed. No
concern was recorded; safety wording, permissions and submission behavior were
not changed. Native-device acceptance was not performed.

## Messages class labels

16 December 2026. On the isolated 8082 preview, a synthetic teacher's Messages
screen was checked at 393×852 before and after migration 348 corrected eligible
system-generated Live responsibility labels in the local test database. The
coaching batch names now have their proper word spacing. [Before](../artifacts/beta-polish-local/timetable-current/messages-class-label-before.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/messages-class-label-after.jpg).
The isolated PostgreSQL upgrade test and 50 workspace-manifest tests passed, as
did backend typecheck. Custom labels and Simulation isolation were covered by
the upgrade test. This migration was not deployed to production.

The separate Updates audience-reference queries now use the same class and
coaching-batch formatter for administrators and assigned staff; their existing
permission and institution filters are unchanged. Four focused tests passed,
including an isolated PostgreSQL check of labels and scope; backend typecheck
also passed. The running local preview backend still serves the previous
compiled query and needs a safe coordinated restart before this separate fix
can be visually checked. It has not been deployed to production.

## Calendar date picker

16 December 2026. In the isolated 8082 preview, a synthetic teacher opened the
Calendar date picker at 393×852. The picker appeared beside the month control;
closing it restored the calendar. No records were changed. [Open picker](../artifacts/beta-polish-local/timetable-current/calendar-picker-after.jpg).
The 38 focused Calendar tests and mobile typecheck passed. The native picker was
not reverified in this check.

## Staff leave setup message

16 December 2026. On the isolated 8082 preview, a synthetic staff account's
phone-width Apply for leave screen was visually checked before and after a copy
change. When both a leave policy is unavailable to the user and the review route
is unconfirmed, the screen now gives one explanation that names both setup needs.
Other server-provided readiness reasons remain visible. Submission and authority
checks were not changed. [Before](../artifacts/beta-polish-local/timetable-current/staff-leave-blocked-before.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/staff-leave-blocked-after.jpg).
Three focused presentation tests and the mobile typecheck passed. This is local
browser evidence, not a live deployment or native-device acceptance.

## Pilot follow-up onboarding, staff and screen polish

14 December 2026. Fresh synthetic accounts and records ran through Chrome on
the isolated [8082 preview](http://localhost:8082). The normal browser and
authenticated domain routes were used. At 1440×900 the founding admin saved
the first campus and two levels of its place tree. The header and institution
editor showed the saved name. The walkthrough opened fresh assessment setup,
published a Calendar date, selected an equipment preset, scheduled an active
person without app access, and routed an offline repair worker's incoming
reports to an explicit coordinator. The role start date used the institution
calendar. The narrow browser tour reviewed a room description against an
explicitly selected existing room and searched published room equipment.
[Browser walkthrough](../artifacts/beta-polish-local/pilot-polish-browser.txt) ·
[Campus setup](../artifacts/beta-polish-local/pilot-polish-child-place.png) ·
[Assessment landing](../artifacts/beta-polish-local/pilot-polish-fresh-assessments.png) ·
[Recurring teacher](../artifacts/beta-polish-local/pilot-polish-offline-recurring-teacher.png) ·
[Repair routing](../artifacts/beta-polish-local/pilot-polish-offline-repair-worker.png) ·
[Published map checks](../artifacts/beta-polish-local/virtual-campus-review-browser.json).

Mobile types and 2,203 tests passed. The backend build and migration 328
passed. The five focused database suites passed 53 tests with the selected
world case disabled in that invocation. That case passed separately with its
disposable target, alongside the other eight onboarding tests. The compiled
authenticated workspace and Dining checks passed 64 tests. Selected-world
checks covered the branch-only campus name, captured offline repair intake,
the passive-teacher publication, and the existing Timetable, Accommodation
and Resources paths. The publication was also exercised in the isolated
normal application.
[Check output](../artifacts/beta-polish-local/pilot-polish-checks.txt).

The iOS and Android exports built successfully. Simulator, emulator, physical
device and shared Live acceptance were outside this verification. Git checks
remain deferred under the protected-worktree instruction. The published
equipment search uses the existing inventory authorization. The Date editors
retain native/browser date entry formats while revised text summaries use
the shared campus date labels.

## Virtual Campus audit verification

Chrome at 390 px used the isolated 8082 preview and synthetic campuses. The
unpublished chooser listed the fixture campuses. With map tiles blocked and
campus name lookup returning 503, the browser switched to coordinates, placed
three outline points, saved the boundary-only draft and reopened it after
reload. The lookup failure did not retain a layout write. Escape closed an already-linked place review. Opening
indoor mapping made no automatic public-plan lookup. The browser selected and
mapped an existing room and the saved draft retained its canonical ID with one
room in the catalogue. The file picker rendered ASCII DXF and a PDF page. It
showed omitted DXF entities, then used the PDF as the private tracing guide
without writing a new draft revision. In the published viewer, search found a
nested room using its building and room name and found the safety fixture. Room
inventory showed pooled supplies and the exact tagged item. The destination
explained why walking directions were unavailable without a reviewed connection.

Twelve tests against a fresh isolated PostgreSQL database covered authenticated
Virtual Campus, reviewed places and source imports. Six selected-world checks
passed, including draft and inventory isolation. All 2,201 mobile tests, both
typechecks, the compiled backend, Expo web export, iOS and Android bundle
exports, and Simulation conformance revision 478 passed. Device interaction,
rendered Simulation and shared Live were outside this run. DXF rendering covers bounded ASCII line geometry. Export
binary DXF, DWG and drawings that need unsupported entities as PDF.

[Browser evidence](../artifacts/beta-polish-local/virtual-campus-review-browser.json) ·
[Campus chooser](../artifacts/beta-polish-local/virtual-campus-chooser.png) ·
[Offline outline](../artifacts/beta-polish-local/virtual-campus-offline-outline.png) ·
[Existing room](../artifacts/beta-polish-local/virtual-campus-existing-room.png) ·
[PDF preview](../artifacts/beta-polish-local/virtual-campus-pdf-preview.png) ·
[Published inventory](../artifacts/beta-polish-local/virtual-campus-published-inventory.png) ·
[Check output](../artifacts/beta-polish-local/virtual-campus-review-checks.txt).

A separate Chrome check at 390 px reproduced that the indoor fixture's item
controls gave no way to open resource linking unless the fixture was selected
on the floor map. The revised item disclosure uses the existing campus-scoped
resource picker. The test added an unlinked synthetic fire extinguisher on
a reviewed room. It found the exact individual holding in a campus catalogue
that also contained pooled supplies, selected it and saved the floor. A fresh server read matched the
existing fixture ID to the exact holding ID. Native pointer interaction and the
external map and image providers were outside this check.
[Resource link receipt](../artifacts/beta-polish-local/virtual-campus-resource-link-browser.json) ·
[Linked fixture](../artifacts/beta-polish-local/virtual-campus-resource-link.png).

### Draft layout control organization

On the isolated 8082 Chrome preview, synthetic drafts exercised the compact
editor toolbar and the wide canvas with a separate tools pane. At 320, 390,
768, 1024 and 1440 px the Add feature action remained reachable without
horizontal scrolling or dock overlap. Keyboard activation opened Setup.
Browser checks switched Plan and 2.5D, used zoom and fit, added a feature,
undid and redid the edit, saved the exact draft, searched Items and entered
and exited publication review without publishing. A separate indoor path
reached place review and floor-plan intake from Setup and saved an exact
resource link on an existing fixture.
[Browser receipt](../artifacts/beta-polish-local/campus-workbench-browser.json) ·
[Desktop editor](../artifacts/beta-polish-local/campus-workbench-desktop.png) ·
[Desktop Setup](../artifacts/beta-polish-local/campus-workbench-setup.png) ·
[Phone editor](../artifacts/beta-polish-local/campus-workbench-phone.png) ·
[Phone Add feature](../artifacts/beta-polish-local/campus-workbench-phone-add.png) ·
[Indoor receipt](../artifacts/beta-polish-local/campus-workbench-interior-browser.json).
Expo type checks, 2,222 mobile tests, web export and Simulation conformance
revision 535 passed. Native rendering and hosted deployment were outside this
check.

### Full-workspace campus layout editing

Synthetic Chrome checks at 320, 390, 768, 1024 and 1440 px confirmed that opening
the asset panel on the left leaves the full canvas in place. The desktop pointer
test staged and cancelled a placement, placed a building at a chosen map point,
dragged it and resized it from a corner. Exact draft read-back confirmed
translation, proportional resizing, undo and redo. The same editor still opened
source intake and publication review. The test did not publish. A separate
390 px Chromium touch run placed a feature by tap, moved it and resized it from
a corner. Independent reads found the expected saved coordinates and footprint.
Seven geometry cases and all 2,229 mobile tests passed. Focused indoor linking
and Simulation conformance revision 536 also passed. Physical iPhone and
Android interaction were outside this check.
[Desktop interaction receipt](../artifacts/beta-polish-local/campus-direct-layout-browser.json) ·
[Left asset library](../artifacts/beta-polish-local/campus-direct-layout-library.png) ·
[Resize handles](../artifacts/beta-polish-local/campus-direct-layout-resized.png) ·
[Phone layout](../artifacts/beta-polish-local/campus-direct-layout-phone.png) ·
[Emulated touch receipt](../artifacts/beta-polish-local/campus-direct-layout-touch-browser.json) ·
[Indoor receipt](../artifacts/beta-polish-local/campus-direct-layout-interior-browser.json).

### Compact asset tray and clearer draft Plan

The isolated 8082 preview used the same synthetic campus across 320, 390, 768,
1024 and 1440 px Chrome viewports. At 320 and 390 px, the asset tray occupied
less than 45 percent of the canvas height. The category menu changed results,
and the user could scroll to the final asset and still reach search. The
desktop library stayed to the left. The outdoor draft Plan showed a grid and
building names. The selected name and editing instructions appeared above
the canvas controls, leaving the square corner handles clear.

A desktop pointer and emulated phone touch placed, moved and resized drafts.
Unchanged draft read-back after cancel and exact geometry read-back after save
confirmed the result. Desktop also exercised Escape, undo, redo, source
intake and publication review without publishing. TypeScript, 2,229 mobile
tests and Simulation conformance revision 537 passed. These browser sizes
use emulation. Physical device and screen-reader acceptance remain open.
[320 px](../artifacts/beta-polish-local/campus-layout-refined-320-add.png) ·
[390 px](../artifacts/beta-polish-local/campus-layout-refined-390-add.png) ·
[768 px](../artifacts/beta-polish-local/campus-layout-refined-768-add.png) ·
[1024 px](../artifacts/beta-polish-local/campus-layout-refined-1024-add.png) ·
[1440 px](../artifacts/beta-polish-local/campus-layout-refined-1440-add.png) ·
[Selection](../artifacts/beta-polish-local/campus-layout-refined-handles.png) ·
[Browser receipt](../artifacts/beta-polish-local/campus-layout-refined-browser.json) ·
[Touch receipt](../artifacts/beta-polish-local/campus-layout-refined-touch-browser.json).

### Campus Layout editor verification

The guided Virtual Campus preview exposes **Edit campus drawing** without
opening its menu. Isolated desktop and phone-sized Chrome opened the Plan
controls with the saved draft intact. **Map building interiors** exposed
**Draw a room** before the description form. Mouse and emulated touch marked
opposite corners and saved the room using the existing review action on an
existing floor and a newly named floor respectively. The desktop run also
rejected a duplicate room name and cancelled an unfinished drawing without
changing the saved draft.
[Desktop drawing entry receipt](../artifacts/beta-polish-local/campus-layout-drawing-entry-desktop.json) ·
[Phone drawing entry receipt](../artifacts/beta-polish-local/campus-layout-drawing-entry-phone.json) ·
[Indoor controls screenshot](../artifacts/beta-polish-local/campus-layout-drawing-entry-indoor-desktop.png).

In isolated localhost Chrome, the editor used the full width at 1440 px and
390 px and kept the shared Back action. Back restored the workspace navigation.
The app bar spanned the canvas, the desktop asset library sat flush against
the left edge, and the former bottom asset dock was absent. The default library
listed all 42 assets with the five common assets first. Desktop scroll and
emulated phone touch scroll reached Whiteboard without editing the draft.
Tap placement and row drag each persisted one item at the chosen position.
[Workspace screenshot](../artifacts/beta-polish-local/campus-layout-drawing-workspace.png) ·
[Desktop asset receipt](../artifacts/beta-polish-local/campus-layout-left-assets-desktop.json) ·
[Phone asset receipt](../artifacts/beta-polish-local/campus-layout-left-assets-phone.json).

Clicking or tapping a placed library opened its properties. The desktop panel
sat to the right of the map while the asset library stayed on the left. The
phone tray left the camera controls reachable. Closing and reopening the
panel preserved an unsaved name. Saving persisted that exact edit and left
the other feature unchanged.
[Desktop properties receipt](../artifacts/beta-polish-local/campus-layout-properties-desktop.json) ·
[Phone properties receipt](../artifacts/beta-polish-local/campus-layout-properties-phone.json).
Clicking the offset Computer label opened the fixture's properties at both
widths. The drawing and its saved revision were unchanged.
[Marker selection receipt](../artifacts/beta-polish-local/campus-layout-marker-properties.json).
Opening Properties on an item near an edge revealed its footprint and handles
when they fit, while retaining zoom and manual pan.
[Desktop camera receipt](../artifacts/beta-polish-local/campus-layout-inspector-camera-browser.json) ·
[Phone camera receipt](../artifacts/beta-polish-local/campus-layout-inspector-camera-phone-browser.json).

Clicks defined four exact vertices of a walkway including two turns. Undo
point corrected a vertex, an unfinished drawing made no database change, and
a drag from the library seeded the next walkway's starting point. Cancelling
left the saved draft unchanged. Keyboard rotation saved the same building's
four rotated vertices after undo and redo. Desktop wheel zoom kept the point
under the cursor in place and left scrolling in the asset library independent.
[Drawing and keyboard receipt](../artifacts/beta-polish-local/campus-layout-drawing.json) ·
[Phone path preview](../artifacts/beta-polish-local/campus-layout-drawing-phone.png) ·
[Wheel receipt](../artifacts/beta-polish-local/campus-layout-wheel-rotation-regression-browser.json).

Dragging the round handle previewed the turned outline, then applied one
undoable edit. Desktop mouse and emulated phone touch both saved the rigid
rotation to the same item. A cancelled touch gesture left the draft unchanged.
[Mouse rotation receipt](../artifacts/beta-polish-local/campus-layout-rotate-mouse-browser.json) ·
[Touch rotation receipt](../artifacts/beta-polish-local/campus-layout-rotate-touch-browser.json) ·
[Touch rotation preview](../artifacts/beta-polish-local/campus-layout-rotate-touch-preview.png).

The actual manual Plan was opened from a saved synthetic boundary draft.
In light and dark Chrome, the dashed campus perimeter and tinted interiors
left the blue learning building, violet library, green lawn, teal water,
gold walkway and other assets distinguishable. Labels used the active theme.
The scene revision and stored item IDs were unchanged after inspection.
[Dark desktop Plan](../artifacts/beta-polish-local/campus-layout-plan-palette-dark-1440.png) ·
[Dark phone Plan](../artifacts/beta-polish-local/campus-layout-plan-palette-dark-390.png) ·
[Light desktop Plan](../artifacts/beta-polish-local/campus-layout-plan-palette-light-1440.png) ·
[Palette receipt](../artifacts/beta-polish-local/campus-layout-plan-palette.json).

The local preview used the default Overpass instance with no regional fallback.
A small public-area probe using the app's query shape returned HTTP 200 with
an HTML error saying the provider could not open its OpenStreetMap database.
The importer requires complete JSON and keeps a boundary-only draft after this
failure. The UI also uses the same notice when the user chooses **Use outline
only** or reopens the result of an earlier failed import.
[Earlier provider probe](../artifacts/beta-polish-local/campus-map-provider-local-probe.json).

The isolated local preview now opts in to OpenFreeMap for drawn-area imports
and uses the approved Vertex window for campus review. Chrome generated a
proposal from a public test boundary with 63 buildings, 61 roads and 52 paths.
The receipt recorded live AI assistance. Chrome opened the assisted place
review and then the drawing editor and its Walkway tool. The stored draft
revision remained unchanged because the proposal was never saved.
[Browser receipt](../artifacts/beta-polish-local/campus-map-live-preview.json) ·
[Live AI review](../artifacts/beta-polish-local/campus-map-live-preview-ai-review.png) ·
[Drawing editor](../artifacts/beta-polish-local/campus-map-live-preview-editor.png).

The editor uses the same draft command, scope and review rules in Live and
Simulation. The six campus-scene tests in disposable copy-on-write worlds
passed, including isolated furniture edits and review of walking links. The
20 campus scene contract tests passed. The mobile suite, TypeScript, web and
iOS bundle export, and backend build with the Simulation conformance check
passed. Browser screenshots used a synthetic campus in the local Live
namespace. Native gestures and the rendered amber editor remain unverified.

### Previous dock placement and panning verification

Before the asset list replaced the dock, Fit in isolated Chrome on 8082 framed a synthetic campus alongside
its open library. Dragging moved a building behind the library. Panning back
made the building selectable again without changing its saved geometry. The
dock and camera controls were reachable at 320, 390, 768, 1024 and 1440 px.

A desktop browser drag showed a placement outline, cancelled an outside
release, and saved exactly one Library at the valid drop. Holding a dock drag
near the right edge panned the view. Returning to the same screen point then
saved a different world position. Separate emulated phone checks saved assets
using touch drag and tap placement. Pointer regression covered move, resize,
undo and redo. Physical device interaction remains open.
[Pan receipt](../artifacts/beta-polish-local/campus-layout-pan-browser.json) ·
[Building revealed](../artifacts/beta-polish-local/campus-layout-pan-revealed.png) ·
[Dock and drag preview](../artifacts/beta-polish-local/campus-layout-dock-pointer-preview.png) ·
[Pointer drop receipt](../artifacts/beta-polish-local/campus-layout-dock-pointer.json) ·
[Edge pan receipt](../artifacts/beta-polish-local/campus-layout-dock-edge.json) ·
[Touch drag receipt](../artifacts/beta-polish-local/campus-layout-dock-touch-drag.json) ·
[Tap placement receipt](../artifacts/beta-polish-local/campus-layout-dock-touch.json).

## Local preview checks for Campus Setup and feedback

Fresh Chrome at 390 px reproduced the Attendance starter returning to the
purpose form after save. With the confirmed response installed in the same
workspace cache, Attendance opened Timetable preparation. Selecting Dining
later moved it into the primary list without changing any manifest destinations.
Dining also opened from **More available areas**, and a failed preference read
left the ordinary Areas list available. A separate browser run saved all 12
starter selections after whole-campus provisioning and reached each owning
workspace or focused setup. The shared conformance lock passed at revision
468. The presentation change is restricted to Live administrator views. Native
and rendered Simulation were outside this pass.
[Browser checks](../artifacts/beta-polish-local/areas-starting-points-browser.json) ·
[Focused list](../artifacts/beta-polish-local/areas-starting-points.png) ·
[More available areas](../artifacts/beta-polish-local/areas-more-available.png).

Port 8082 uses Expo Fast Refresh and the isolated loopback API with synthetic
accounts. Restart the isolated API after rebuilding backend code, then restart
Metro's API proxy so it uses the new loopback address. The shared Live release
was outside this pass.

- Chrome at 390 px followed the Readiness links to staff and classes without
  a campus. An administrator saved one placement through each owning form.
  Both records left their unplaced lists and Main Campus’s counts advanced.
  Compiled HTTP also verified that inactive staff do not keep the placement
  check open. A captured-world check read its own placement count. Twenty
  backend tests, 2,180 mobile tests, both typechecks, the backend build, Expo
  web export and conformance revision 426 passed. Native was outside this pass.
  [Browser checks](../artifacts/beta-polish-local/setup-readiness-placement-browser.json) ·
  [Unplaced staff](../artifacts/beta-polish-local/setup-readiness-unplaced-staff.png) ·
  [Updated readiness](../artifacts/beta-polish-local/setup-readiness-after-placement.png) ·
  [Check output](../artifacts/beta-polish-local/setup-readiness-placement-checks.txt).
- Chrome at 390 px added a Work Profile to an existing synthetic person. The
  receipt recorded the sole active campus and no invitation. Setup readiness
  counted the new staff member at that campus. Compiled HTTP verified zero,
  one and multiple active campuses, campus-local date, the account-coupled
  route and exact replay after a second campus was added. A real captured
  world kept its automatic placement isolated from the source and sibling.
  Twenty-five backend tests, typecheck, build and conformance revision 425
  passed. Native was outside this pass.
  [Browser checks](../artifacts/beta-polish-local/staff-placement-browser.json) ·
  [Readiness screenshot](../artifacts/beta-polish-local/staff-placement-readiness.png) ·
  [Check output](../artifacts/beta-polish-local/staff-placement-checks.txt).
- Chrome at 390 px showed the learner’s assignment in All campuses and
  at the class’s current campus, excluded it at the sibling campus, and opened
  the exact assignment from Work. Authenticated HTTP also covered unlocated
  work, a future class transfer, reviewer and Waiting projections, and exact
  access after filtering. Moving the captured placement in one real COW world
  changed its Work without changing the source or sibling. Sixty-seven backend
  checks, backend typecheck and build, and conformance revision 424 passed.
  Native was outside this pass.
  [Browser checks](../artifacts/beta-polish-local/class-work-browser.json) ·
  [Assigned campus](../artifacts/beta-polish-local/class-work-assigned-campus.png) ·
  [Sibling campus](../artifacts/beta-polish-local/class-work-other-campus.png) ·
  [Check output](../artifacts/beta-polish-local/class-work-checks.txt).
- Chrome at 390 px showed a room-linked repair at its original campus after
  the equipment moved and the item-only repair at the destination campus.
  Authenticated HTTP checks exercised the actual equipment move and matched
  Repairs, counts and Work. The Facilities captured-world check also exercised
  scoped list, Work and recently verified repair reads. Sixty-four focused
  backend tests, the backend build and conformance revision 423 passed. This
  change had no client code edits. Native was outside this pass.
  [Browser checks](../artifacts/beta-polish-local/repair-campus-browser.json) ·
  [Original campus](../artifacts/beta-polish-local/repair-campus-reported-room.png) ·
  [Destination campus](../artifacts/beta-polish-local/repair-campus-moved-item.png) ·
  [Check output](../artifacts/beta-polish-local/repair-campus-checks.txt).
- Chrome at 390 px opened the appointed campus’s daily register deadline, saved
  **11:30 Asia/Kolkata** over the UTC institution default, then restored
  inheritance. A sibling campus and an expired appointment were refused.
  Compiled authenticated checks covered exact replay, changed input, invalid
  times, stale revisions and zone mismatches. A captured-world test verified no
  teacher Work before 06:00 UTC, teacher Work at the deadline, exactly one
  reminder at 06:15 UTC and principal escalation at 07:00 UTC. The source and
  sibling retained their institution deadline. Migration 324 was applied to
  the isolated database. Twenty-four focused backend tests, one captured-world
  test, 2,180 mobile tests, both typechecks, the backend build, Expo web export
  and conformance revision 422 passed. Native and rendered amber checks were
  outside this pass.
  [Browser checks](../artifacts/beta-polish-local/campus-daily-deadline-browser.json) ·
  [Screenshot](../artifacts/beta-polish-local/campus-daily-deadline.png) ·
  [Check output](../artifacts/beta-polish-local/campus-daily-deadline-checks.txt).
- Staff Work uses the class’s dated primary campus for a daily register.
  A subject register uses the linked effective lesson room, with dated class
  placement as fallback. The browser at 390 px verified a North room for a
  South class, a roomless lesson, and exact links to the subject and daily
  registers. The daily card shows the institution-local class time.
  Compiled HTTP verified the two modes and denied unrelated staff without
  creating a daily register during Work reads. The captured-world test
  checked branch-scoped Work, exact completion-source lookup, cutoff and
  unchanged source and sibling defaults. A mounted workspace projection
  test retained a completion message whose location could not be confirmed.
  Native and rendered Simulation were unrun.
  [Browser checks](../artifacts/beta-polish-local/attendance-work-campus-browser.json) ·
  [Subject register Work](../artifacts/beta-polish-local/attendance-work-campus-subject.png) ·
  [Daily register Work](../artifacts/beta-polish-local/attendance-work-campus-daily.png) ·
  [Check output](../artifacts/beta-polish-local/attendance-work-campus-checks.txt).
- School class and coaching batch labels now use the academic catalogue’s
  formatter in Attendance and attendance Work. Chrome at 390 px rendered
  **Class 7 A** in school Work and **JEE Dropper Batch A** in coaching Work.
  The coaching task opened the exact daily register with the same heading.
  Compiled HTTP also confirmed the register list and the old and current
  coaching lookup terms returned the same learner and class ID. In a captured
  world, a coaching label appeared in the due task and new reminder, while
  the source kept its school class label. No stored attendance or previously
  delivered reminder was rewritten. Native rendering was outside this pass.
  [Browser checks](../artifacts/beta-polish-local/attendance-cohort-browser.json) ·
  [School Work](../artifacts/beta-polish-local/attendance-cohort-school-work.png) ·
  [Coaching Work](../artifacts/beta-polish-local/attendance-cohort-coaching-work.png) ·
  [Coaching register](../artifacts/beta-polish-local/attendance-cohort-coaching-register.png) ·
  [Check output](../artifacts/beta-polish-local/attendance-cohort-checks.txt).
- The local 8082 build shows **JEE Dropper Batch A** on learner and guardian
  Today in Chrome at 390 px. Both family accounts still open the same
  published Timetable period and room. Compiled HTTP checks ran a school-to-
  coaching catalogue rename against the same enrollment, leave request and
  scheduled register. Family Today returned a revised workspace manifest,
  and authenticated leave and register reads returned the current label.
  The same guardian relationship read kept its original label in the source
  and sibling of a captured world. Native rendering was outside this pass.
  [Browser checks](../artifacts/beta-polish-local/family-cohort-browser.json) ·
  [Learner Today](../artifacts/beta-polish-local/family-cohort-learner.png) ·
  [Guardian Today](../artifacts/beta-polish-local/family-cohort-guardian.png) ·
  [Exact period](../artifacts/beta-polish-local/family-cohort-timetable.png) ·
  [Check output](../artifacts/beta-polish-local/family-cohort-checks.txt).
- Chrome at 390 px reproduced a policy notification with the wrong revision
  showing an unavailable warning alongside the policy and its acknowledgement
  action. The corrected screen withheld the details and action, preserved the
  unread notice and offered the policy list. An authorized staff member then
  opened the exact published revision from the bell, separately acknowledged
  it, and saw its Work item clear without a manual refresh. Repeating the
  acknowledgement returned the same receipt. Publishing the successor retired
  the old link and delivered a separate unread notice. The isolated run used
  the real publisher and typed outbox worker.
  [Browser evidence](../artifacts/beta-polish-local/policy-notification-browser.json) ·
  [Bell](../artifacts/beta-polish-local/policy-notification-bell.png) ·
  [Acknowledged version](../artifacts/beta-polish-local/policy-notification-acknowledged.png).
- Fresh Chrome checks on the same preview covered saved repair settings, the
  inline visit-place action and host choices, the exact Resource Issue action
  with no nested buttons, Accommodation's resident filter and access hint, a
  missing Care owner name and its subsequent profile update, and Reports draft
  creation returning 201. Focused backend checks also covered attendance
  registers and timetable publication. All 2,179 mobile tests, the mobile
  typecheck, the Expo web export and conformance revision 421 passed. The two
  attendance cases skipped in the ordinary run passed against a separate
  captured-world target. Native and rendered amber behavior were outside this
  pass.
  [Operations browser](../artifacts/beta-polish-local/operational-recheck-browser.txt) ·
  [Repairs browser](../artifacts/beta-polish-local/operational-recheck-repair-settings.txt) ·
  [Care browser](../artifacts/beta-polish-local/operational-recheck-care-browser.txt) ·
  [Reports browser](../artifacts/beta-polish-local/operational-recheck-reports-browser.txt) ·
  [Check output](../artifacts/beta-polish-local/policy-notification-checks.txt).
- Chrome at 390 px followed **Profile → Workspaces → Campuses and branches**,
  created a physical branch, and verified the selected institution stayed the
  same while the new branch became selected. **Create a workspace** created a
  distinct institution and continued into its onboarding. A staff member
  without the Campus Setup contribution did not see the branch link. This
  change uses the existing namespace checks and setup/catalogue APIs in both
  environments. Provisioning retains its existing Live-only control. Native
  and rendered amber checks were outside this pass.
  [Browser checks](../artifacts/beta-polish-local/workspace-branch-browser.json) ·
  [Workspace choices](../artifacts/beta-polish-local/workspace-branch-choices.png) ·
  [Branch screen](../artifacts/beta-polish-local/workspace-branch-location.png) ·
  [Check output](../artifacts/beta-polish-local/workspace-branch-checks.txt).
- The actual event register service accepted an assigned staff member’s
  complete register at the exact campus closing instant and refused another
  complete register one millisecond after its cutoff without changing its
  revision. Retrying the accepted lock after its cutoff returned the saved
  state. The test used an injected clock and synthetic PostgreSQL records,
  alongside the real captured-world isolation test. Conformance revision 421
  passed. [Cutoff output](../artifacts/beta-polish-local/campus-event-window-cutoff.txt).
- Campus event attendance windows were saved and restored through the real
  Campus rules editor in Chrome at 390 px. The appointee saw only the assigned
  campus and lost access after revocation. Compiled authenticated checks created
  and published a synthetic event, distinguished inherited, explicit and
  unlinked session places, verified the same rule in Work and the register, and
  refused early attendance before accepting an exact record after inheritance
  was restored. They also verified event appointments use the institution date,
  exact receipt replay, conflicting and stale requests, and role separation.
  The captured-world integration checked that saving and replaying a branch
  rule left the source and sibling unchanged. Ten focused authenticated tests,
  one captured-world test, 2,178 mobile tests, both typechecks, backend build
  and conformance revision 420 passed. Applied migrations 322 and 323 to the
  isolated database. Native rendering was outside this pass.
  [Browser checks](../artifacts/beta-polish-local/campus-event-window-browser.json) ·
  [Appointment](../artifacts/beta-polish-local/campus-event-window-appointment.png) ·
  [Editor](../artifacts/beta-polish-local/campus-event-window.png) ·
  [Check output](../artifacts/beta-polish-local/campus-event-window-checks.txt).

- Chrome at 390 px opened North Campus rules directly from Campus Setup,
  read its term dates without reselecting the campus, and kept North Campus on
  both browser and app Back. The administrator saved and reset North's
  observation window. The South record stayed identical. A scoped appointee
  could open their event register rules while direct administrator-only,
  sibling and duplicate-campus selections exposed no editor. Fifteen compiled
  HTTP, two captured-world and 2,195 mobile checks passed along with both
  typechecks, backend build, web export and conformance revision 470. Rendered
  Simulation and native devices were outside this pass.
  [Browser checks](../artifacts/beta-polish-local/branch-rule-entry-browser.json) ·
  [Rule list](../artifacts/beta-polish-local/branch-rule-entry-list.png) ·
  [Saved rule](../artifacts/beta-polish-local/branch-rule-entry-observation.png).
- The first campus event observation pass used the administrator rule.
  Isolated Chrome at 390 px saved a North Campus override, opened a session
  using the event’s saved room, and verified the register displayed the override
  and returned to institution defaults after reset. South Campus and North
  Campus’s entry rule remained unchanged. Compiled HTTP verified that staff
  entry-rule authority cannot edit observation rules, scoped defaults stay
  separate, and the register rejects an out-of-window observation before
  accepting it after reset. Fifteen HTTP tests, two captured-world/cutoff tests,
  2,184 mobile tests, both typechecks, backend build, web export and conformance
  revision 445 passed. Applied migration 326 only to the isolated preview DB.
  Native and rendered Simulation were unrun.
  [Browser checks](../artifacts/beta-polish-local/campus-observation-browser.json) ·
  [Editor](../artifacts/beta-polish-local/campus-observation-editor.png) ·
  [Register](../artifacts/beta-polish-local/campus-observation-register.png) ·
  [Check output](../artifacts/beta-polish-local/campus-observation-checks.txt).
- With migration 327 on isolated 8082, Chrome at 390 px used Responsibilities to
  create an observation-only role, appointed it to North Campus, and used the
  staff account to open Campus rules, save the reviewed hours and restore
  inheritance. Register timing and the sibling campus were denied. South’s
  administrator read confirmed inheritance remained unchanged, and ending the
  appointment refused the staff member’s next read. Seventeen compiled HTTP
  tests covered the exact permissions, writes and revoked replay. Two
  captured-world checks included a branch-only appointment and rule. The source
  and sibling retained their original defaults. All 2,199 mobile tests,
  both typechecks, backend build, web export and conformance revision 475 passed.
  Native devices, rendered Simulation and shared Live were unrun.
  [Browser checks](../artifacts/beta-polish-local/campus-observation-appointment-browser.json) ·
  [Assignment review](../artifacts/beta-polish-local/campus-observation-appointment-appointment.png) ·
  [Saved rule](../artifacts/beta-polish-local/campus-observation-appointment.png) ·
  [Check output](../artifacts/beta-polish-local/campus-observation-appointment-checks.txt).
- Chrome at 390 px used the North Campus clock while the browser itself used
  UTC. An observation typed into the ordinary register retained its exact
  instant and millisecond precision in the history response. History displayed
  the observation and saved-record timestamps separately with the campus offset.
  The same entry and history rendered in Light and Dark. Compiled HTTP
  verified the campus, explicit-room and institution-fallback clock selection
  and denied an unrelated appointee. Fifteen authenticated HTTP tests, two
  captured-world and cutoff tests, 2,185 mobile tests, both typechecks, backend
  build, web export and conformance revision 447 passed. This was an additive
  response change without a migration. Native and rendered Simulation were
  unrun at that checkpoint.
  [Browser receipt](../artifacts/beta-polish-local/campus-event-history-browser.json) ·
  [Light](../artifacts/beta-polish-local/campus-event-history.png) ·
  [Dark](../artifacts/beta-polish-local/campus-event-history-dark.png) ·
  [Check output](../artifacts/beta-polish-local/campus-event-history-checks.txt).
- The event register now asks which occurrence of a repeated campus time
  the recorder observed. In isolated Chrome at 390 px, the two occurrences
  displayed different UTC offsets. An attempted save before choosing sent
  zero attendance requests. Choosing the later occurrence sent one request,
  and the history response preserved the exact UTC instant and milliseconds.
  Mounted web, iOS and Android controls covered the choice with controlled
  picker events. The focused tests distinguished skipped clock times, tested
  instant bounds and covered a half-hour offset change. The retained selected-world
  test exercises the same event clock and window, and the form adds no new API,
  model effects or storage. Native rendering and rendered Simulation were unrun.
  [Browser receipt](../artifacts/beta-polish-local/campus-event-repeated-clock-browser.json) ·
  [Choice](../artifacts/beta-polish-local/campus-event-repeated-clock.png) ·
  [Saved in Light](../artifacts/beta-polish-local/campus-event-repeated-clock-saved.png) ·
  [Saved in Dark](../artifacts/beta-polish-local/campus-event-repeated-clock-dark.png) ·
  [Check output](../artifacts/beta-polish-local/campus-event-repeated-clock-checks.txt).
- Institution Insights now compares two campuses on the same reporting period in
  the isolated 8082 preview. Chrome tested the keyboard disclosure, pairing and
  swapping two exact campus IDs, and selectors at 320, 390, 768, 1024 and 1440 px.
  The example distinguishes one configured class from zero and missing result
  data from a numerical zero. Injected unavailability and mismatched periods
  withheld the comparison until retry returned two valid reports. Light and
  Dark were rendered. The UI uses the current scoped analytics read twice, with
  no backend, database or Simulation changes. Chrome also verified that a
  branch-appointed viewer sees their branch overview without the comparison.
  Thirteen focused backend tests, one captured-world regression, 2,177 mobile
  tests, mobile typecheck, Expo web export and conformance revision 417 passed.
  Native and rendered amber checks were outside this pass.
  [Browser checks](../artifacts/beta-polish-local/campus-comparison-browser.json) ·
  [Branch access](../artifacts/beta-polish-local/campus-comparison-branch-authority.json) ·
  [Selectors](../artifacts/beta-polish-local/campus-comparison.png) ·
  [Results](../artifacts/beta-polish-local/campus-comparison-results.png) ·
  [Dark results](../artifacts/beta-polish-local/campus-comparison-dark.png) ·
  [Check output](../artifacts/beta-polish-local/campus-comparison-checks.txt).

- Chrome compared three campuses at widths from 320 to 1440 px using the
  same reporting period. Adding the third campus started a separate scoped
  read. Swapping an occupied choice kept the selections distinct, and removing
  the campus stopped its future reads. A failed third report or a date mismatch
  withheld the figures until all reports matched. An appointed viewer saw
  only the authorized campus and lost access after revocation. The 2,196 mobile tests,
  mobile typecheck, Expo web export and existing Simulation conformance lock
  passed. Native devices were unrun.
  [Browser checks](../artifacts/beta-polish-local/campus-comparison-three-browser.json) ·
  [Branch access](../artifacts/beta-polish-local/campus-comparison-three-branch-authority.json) ·
  [Selectors](../artifacts/beta-polish-local/campus-comparison-three-selectors.png) ·
  [Results](../artifacts/beta-polish-local/campus-comparison-three-results.png) ·
  [Dark results](../artifacts/beta-polish-local/campus-comparison-three-dark.png).
- Chrome at 390 px created and assigned **View campus insights**, discovered the
  appointee’s branch from Areas and opened the campus snapshot. A sibling deep
  link and the saved branch link after revocation were refused. The appointee’s
  view withheld Finance and the People drill-down. Thirteen focused backend
  tests covered the existing principal views and the new branch path, including
  exact campus and class scope, future and revoked appointments, and blocked
  institution reviews. One real copy-on-write test passed with source and sibling
  authority isolated. Backend and mobile typechecks, the backend build, 2,175
  mobile tests and conformance revision 417 passed. Native rendering and physical
  devices were outside this pass.
  [Browser checks](../artifacts/beta-polish-local/campus-insights-appointment-browser.json) ·
  [Overview](../artifacts/beta-polish-local/campus-insights-appointment-overview.png) ·
  [Snapshot](../artifacts/beta-polish-local/campus-insights-appointment-snapshot.png) ·
  [Check output](../artifacts/beta-polish-local/campus-insights-appointment-checks.txt).
- Chrome at 390 px showed both records with All campuses selected, separated
  visit and attendance review work by campus, and opened both exact owning
  links. Compiled authenticated checks preserved unlocated work, changed the
  scoped attention counts, kept private permissions, followed a visit from
  a room to a whole-campus destination, and removed attendance review after
  finalization. Real copy-on-write tests confirmed the same source filters
  without changing the source world or a sibling. The backend typecheck,
  67 focused backend tests, 2,174 mobile tests and conformance revision 415
  passed. The dock badge remains institution-wide. Native rendering and
  physical devices were outside this pass.
  [Browser checks](../artifacts/beta-polish-local/located-review-work-browser.json) ·
  [Visit Work](../artifacts/beta-polish-local/located-review-work-visit.png) ·
  [Attendance Work](../artifacts/beta-polish-local/located-review-work-attendance.png) ·
  [Check output](../artifacts/beta-polish-local/located-review-work-checks.txt).
- Chrome at 390 px verified the Work campus filter for event registers through
  an assigned staff account. An inherited North room and an explicit South room
  had the same room name and distinct campus labels. Each branch showed its
  own register and retained the unlinked register. The South task opened the
  exact authorized register. Authenticated HTTP verified unfiltered and
  filtered results, unchanged exact access and refusal to expose register work
  to a branch appointee without an event assignment. A published branch-only
  register appeared in the correct Work scope in a captured world. Its sibling
  and source did not see it. The change reuses the existing screen and selected
  database, with no new API or schema. Native rendering and rendered Simulation
  were unrun.
  [Browser receipt](../artifacts/beta-polish-local/event-work-campus-browser.json) ·
  [North in Light](../artifacts/beta-polish-local/event-work-campus-north.png) ·
  [South in Dark](../artifacts/beta-polish-local/event-work-campus-south.png) ·
  [Check output](../artifacts/beta-polish-local/event-work-campus-checks.txt).
- In isolated Chrome at 390 px, an assigned invigilator saw two different
  examinations in All campuses. Each campus filter showed its own exam
  title and campus-qualified Exam Hall. The South offer opened its exact
  exam, accepted through Exam day, and left Work while the North offer
  remained. Compiled HTTP moved a practical to a different campus, verified
  that its reissued offer followed the new room, and withheld it from an
  unauthorized learner. The class-led exam regression checked the domain
  request path, and the canonical course world test resolved the exact
  message and room only in the branch that owned them. The app kept the
  existing offer response path. Native and rendered Simulation were unrun.
  [Browser receipt](../artifacts/beta-polish-local/invigilation-campus-browser.json) ·
  [Academic campus in Light](../artifacts/beta-polish-local/invigilation-campus-north.png) ·
  [South Academic campus in Dark](../artifacts/beta-polish-local/invigilation-campus-south.png) ·
  [Check output](../artifacts/beta-polish-local/invigilation-campus-checks.txt).
- Chrome at 390 px opened reusable People groups from a configured course,
  picked A1 in **Lab batch**, and reviewed, saved and published the activity with
  the same batch ID in both receipts. Compiled authenticated checks published
  distinct A1/A2 events and verified learner-specific visibility, exclusion of
  non-enrolled group members, refusal of empty dated selections and draft writes
  from older clients. Editing the group left the published roster intact.
  The elective preview identified the relevant published batch and its current
  membership revision. A real COW branch published with both roster sources
  captured, replayed the result and left the source and sibling unchanged.
  [Browser checks](../artifacts/beta-polish-local/course-lab-batch-browser.json) ·
  [Review](../artifacts/beta-polish-local/course-lab-batch-review.png) ·
  [Published plan](../artifacts/beta-polish-local/course-lab-batch-published.png) ·
  [Check output](../artifacts/beta-polish-local/course-lab-batch-checks.txt).
- Chrome at 390 px created a class with a selected semester, reviewed the
  term name, saved it, reloaded the class, and cleared the link through the
  existing review. The compiled authenticated journey verified exact receipts,
  unavailable and wrong-year term refusals, and preservation when an older
  client omits the field. The copy-on-write test linked a branch-only coaching
  batch to a captured term while the source and sibling retained their state.
  The isolated migration, application typechecks, 2,173 mobile tests, 68 focused
  backend tests and conformance revision 410 passed. Native rendering and
  physical devices were outside this pass.
  [Browser checks](../artifacts/beta-polish-local/class-semester-browser.json) ·
  [Review screen](../artifacts/beta-polish-local/class-semester-review.png) ·
  [Check output](../artifacts/beta-polish-local/class-semester-checks.txt).
- Chrome at 390 px used Course details to review and save weekly lecture,
  tutorial and practical hours, reopened the course and saw the same values
  in Plan sessions. The compiled authenticated API covered rejected hour
  inputs, exact replay, conflicting reuse, older-client preservation, explicit
  clearing and the existing authorized reads. A real COW run saved hours on
  its own course while the source and sibling retained their earlier state.
  The mobile suite passed 2,172 tests, and conformance revision 409 verified.
  Feedback was rechecked on the refreshed development preview through the
  header, Profile, a lost-response retry, and the company inbox. Native
  rendering and physical devices were outside this pass.
  [Browser checks](../artifacts/beta-polish-local/course-contact-hours-browser.json) ·
  [Course review](../artifacts/beta-polish-local/course-contact-hours-review.png) ·
  [Planning view](../artifacts/beta-polish-local/course-contact-hours-planning.png) ·
  [Check output](../artifacts/beta-polish-local/course-contact-hours-checks.txt).
- The Courses catalogue at 390 px Chrome excluded a basic learning group
  that remained visible in All groups. Searching by course code and
  programme found the authorized course. Set up course opened the academic
  fields directly, and the existing reviewed creation saved the selected
  programme, credits and exact learner. The new course was found by code
  and opened after a reload. Compiled HTTP verified filtering before
  pagination, department search and learner enrollment access. An actual
  COW branch found its renamed programme by the enrolled learner, while
  source and sibling searches did not return it. Native rendering was
  outside this pass.
  [Catalogue](../artifacts/beta-polish-local/course-catalogue-search.png) ·
  [Course review](../artifacts/beta-polish-local/course-catalogue-review.png) ·
  [Saved course](../artifacts/beta-polish-local/course-catalogue-saved.png) ·
  [Browser checks](../artifacts/beta-polish-local/course-catalogue-browser.json) ·
  [Check output](../artifacts/beta-polish-local/course-catalogue-checks.txt).
- Chrome at 390 px entered Programmes from Academic structure through
  Courses, created a programme with an award and Organization department,
  linked an unused course with the existing reporting code, and reloaded
  the exact saved selection. Compiled HTTP verified role checks, same-request
  recovery, same-institution department and course binding, department rename
  and removal behavior, and a legacy client's update of a linked course. A
  real copy-on-write branch renamed the captured programme and linked its
  course while the source and sibling retained the original catalogue and
  standalone course key.
  [Browser checks](../artifacts/beta-polish-local/programme-catalogue-browser.json) ·
  [Programme review](../artifacts/beta-polish-local/programme-catalogue-review.png) ·
  [Course review](../artifacts/beta-polish-local/programme-course-review.png) ·
  [Backend checks](../artifacts/beta-polish-local/programme-catalogue-backend.txt).
- The compiled GPA journey reproduced an examiner-detail 403 on the preceding
  build. The stored appointment used the database session date while the
  permission check used the institution date. Migration 317 aligns the
  appointment with the institution calendar. The same compiled test now
  exercises explicitly different time zones and completes marking, independent
  review and GPA publication. The other compiled course tests, selected-world
  course cycle, 2,170 mobile tests, both type checks, backend build and Simulation
  conformance 408 passed. Native devices and rendered Simulation were unrun.

- Chrome at 390 px assigned a synthetic Branch principal to North Campus
  through Responsibilities. The recipient found Campus rules in Areas, saw
  only North Campus, and saved term dates and QR check-in windows. The browser
  verified that revocation removed both settings from the recipient while the
  administrator retained access to the saved records. Compiled HTTP split the
  two permissions across North and South and denied read/write against the
  wrong campus or policy, a future appointment, and replay after revocation.
  A real copy-on-write world allowed its inherited campus appointee to save
  term dates and revoked access within the branch. The source and sibling
  still held their original appointment and settings. Simulation conformance
  revision 405 passed. Native devices and rendered Simulation were unrun.
  [Browser checks](../artifacts/beta-polish-local/campus-policy-browser.json) ·
  [Appointment](../artifacts/beta-polish-local/campus-policy-appointment.png) ·
  [Appointee editor](../artifacts/beta-polish-local/campus-policy-term-window.png) ·
  [Backend checks](../artifacts/beta-polish-local/campus-policy-backend.txt).

- Chrome at 390 px refused class teaching outside the linked room’s
  North Campus term. Removing the room used the class’s dated South Campus
  placement and saved a draft visible in the South plans filter. Compiled
  HTTP verified coexisting activity and recurring drafts, publication without
  replacing recurring periods, learner campus filtering and genuine overlap
  refusal. Captured-world Timetable and Daily Plan regressions passed.
  Migration 325 was applied to the isolated database. Twenty-six focused
  backend tests, backend build and typecheck, and conformance revision 430
  passed. Native and rendered Simulation were outside this pass.
  [Browser checks](../artifacts/beta-polish-local/class-campus-term-browser.json) ·
  [Term refusal](../artifacts/beta-polish-local/class-campus-term-refusal.png) ·
  [South Campus plans](../artifacts/beta-polish-local/class-campus-term-filter.png) ·
  [Check output](../artifacts/beta-polish-local/class-campus-term-checks.txt).

- Chrome at 390 px selected between identically named rooms in the recurring
  timetable. Publication refused the North room after its campus term changed.
  Selecting the South room published its exact link alongside a concurrent
  lesson in Other Campus's Room 101. Compiled HTTP also verified that two
  differently labelled bookings for the same room clash, that copies and older
  saves retain links, and that an explicit clear removes the link. The
  copy-on-write timetable test isolated branch term dates. Twenty-six focused
  timetable and course tests, 2,180 mobile tests, both typechecks, the backend
  build, Expo web export and conformance revision 434 passed. The dated lesson
  editor shared the picker and was typechecked. Its rendered flow and native
  devices were unrun.
  [Browser checks](../artifacts/beta-polish-local/recurring-room-browser.json) ·
  [Selected room](../artifacts/beta-polish-local/recurring-room-selected.png) ·
  [Term refusal](../artifacts/beta-polish-local/recurring-room-term-refusal.png) ·
  [Check output](../artifacts/beta-polish-local/recurring-room-checks.txt).

- Chrome at 390 px distinguished two rooms named Lab 101 and kept the
  exact campus place visible in the course draft review. The North Campus
  dates were refused with the current window. The same date saved a private
  draft in the South Campus room. Authenticated HTTP checked a late policy
  change at publication, retained draft and exact replay, unchanged
  behavior for unlocated courses, and restoration of inheritance. A
  captured-world lab was refused and then published after a branch-only
  term correction. Twenty-four backend tests, 2,180 mobile tests, both
  typechecks, the backend build, Expo web export and conformance revision
  427 passed. Native and rendered Simulation were outside this pass.
  [Browser checks](../artifacts/beta-polish-local/course-campus-term-browser.json) ·
  [Refusal and exact location](../artifacts/beta-polish-local/course-campus-term-refusal.png) ·
  [Check output](../artifacts/beta-polish-local/course-campus-term-checks.txt).

- Chrome at 390 px distinguished three Daily Plan rooms called Room 101.
  Saving the occupied room exposed the exact conflict and disabled
  publication. Selecting the available South Campus room published the
  one-day change and displayed its campus path in the current timetable.
  Compiled HTTP checked the canonical ID, excluded virtual and actively
  residential places and denied catalogue access to an ordinary teacher.
  The captured-world check read its own renamed campus and preserved
  accepted teaching cover. Native devices and rendered Simulation were unrun.
  [Room picker](../artifacts/beta-polish-local/daily-room-selection.png) ·
  [Published day](../artifacts/beta-polish-local/daily-room-published.png) ·
  [Browser checks](../artifacts/beta-polish-local/daily-room-browser.json) ·
  [Check output](../artifacts/beta-polish-local/daily-room-checks.txt).

- Daily Plan applies the campus term window to new, moved or reinstated
  periods. Chrome at 390 px saved a moved period, retained its linked room and
  saved reason, showed the campus and date window that blocked publication,
  and then published and displayed a cancellation while retaining the other
  period. Compiled HTTP exercised the physical-room and dated-class fallback
  in one plan, late restriction, no publication on refusal, and preservation
  of an existing lesson with corrected materials. A real copy-on-write world
  set an independent term window, retained the refused draft, and published
  a cancellation while its source and sibling retained the original period.
  Native devices and rendered Simulation were unrun. Simulation conformance
  revision 404 passed.
  [Browser checks](../artifacts/beta-polish-local/daily-plan-campus-term-browser.json) ·
  [Blocker](../artifacts/beta-polish-local/daily-plan-campus-term-blocked.png) ·
  [Published day](../artifacts/beta-polish-local/daily-plan-campus-term-cancelled.png) ·
  [Backend checks](../artifacts/beta-polish-local/daily-plan-campus-term-backend.txt).

- In Chrome at 390 px, a synthetic administrator opened Terms, selected a
  branch, reviewed and saved campus dates, checked the planner's exact window,
  reloaded the editor, and restored the institution dates. Compiled HTTP
  verified authorization, CSRF, data bounds, same-request replay, stale
  revisions and sibling-campus inheritance. The recurring service rejected
  dates outside a dated placement window, rechecked a draft after the branch
  window changed, retained the existing published schedule, and published the
  same draft once inheritance was restored. An isolated copy-on-write world
  inherited the window and reset it while its source and sibling kept their
  original decisions. Mobile and backend type checks, 2,169 mobile tests,
  21 focused backend tests, the backend build and Simulation conformance 401
  passed. Native devices and rendered Simulation were unrun.
  [Browser checks](../artifacts/beta-polish-local/campus-term-window-browser.json) ·
  [Review](../artifacts/beta-polish-local/campus-term-window-review.png) ·
  [Inheritance](../artifacts/beta-polish-local/campus-term-window-inherited.png) ·
  [Backend checks](../artifacts/beta-polish-local/campus-term-window-backend.txt).

- At 390 px, Chrome showed the overlap after an institution term changed and
  kept the original campus values visible. **Use effective dates** filled the
  exact overlap, and the editor saved it after review. A second institution
  change left the windows disjoint. The editor explained the conflict and
  accepted a reviewed return to inheritance. Authenticated HTTP verified the
  planner's clipped dates, the no-overlap refusal and exact reset. Twenty-two
  backend checks, the five-case captured timetable suite, 2,195 mobile tests,
  typechecks, backend build, Expo web export and conformance revision 471
  passed. Rendered Simulation and native devices were unrun.
  [Browser checks](../artifacts/beta-polish-local/effective-campus-term-browser.json) ·
  [Effective dates](../artifacts/beta-polish-local/effective-campus-term-overlap.png) ·
  [No overlap](../artifacts/beta-polish-local/effective-campus-term-empty.png).

- In Chrome at 390 px, an institution administrator selected a synthetic
  branch, reviewed and saved its QR check-in window, reloaded the screen, and
  restored the institution default. The response and follow-up read matched
  both changes. Real PostgreSQL exercised a learner check-in outside the
  institution window that became valid under the physical classroom's campus
  rule. The test retained the campus rule revision in attendance evidence and
  verified validation, stale revisions, administrator-only writes and exact request
  replay. A real copy-on-write world inherited a campus rule and reset it
  without changing its source or sibling. Native QR scanning and rendered
  Simulation were unrun. Conformance revision 400 passed.
  [Browser checks](../artifacts/beta-polish-local/campus-qr-rule-browser.json) ·
  [Review](../artifacts/beta-polish-local/campus-qr-rule-review.png) ·
  [Inherited setting](../artifacts/beta-polish-local/campus-qr-rule-inherited.png) ·
  [Backend checks](../artifacts/beta-polish-local/campus-qr-rule-backend.txt).

- A campus timetable role was created and assigned to a synthetic staff member
  in Chrome at 390 px. The recipient saw the published North Campus lesson and
  lost the scoped view after revocation. Compiled HTTP also covered building
  assignment, a room moved out of that building, wrong-target submissions,
  roster and source-link omission, and sibling-campus and planning denial.
  The same role and timetable owners accepted a branch-only appointment in an
  isolated selected world. The source and sibling denied the scoped read.
  Native devices and rendered Simulation were unrun. This is published
  timetable access. Branch administration remains open.
  [Browser checks](../artifacts/beta-polish-local/scoped-timetable-browser.json) ·
  [Appointment](../artifacts/beta-polish-local/scoped-timetable-appointment.png) ·
  [Timetable](../artifacts/beta-polish-local/scoped-timetable-reader.png) ·
  [Backend checks](../artifacts/beta-polish-local/scoped-timetable-backend.txt).

- Responsibilities at 390 px Chrome filtered roles by Campus, reviewed the
  exact North Campus target, and refused a save after the reviewed role had
  changed on the server. A fresh review saved the newer revision. The
  recipient saw only the appointed published timetable and lost it after
  revocation. A class review named Mathematics and its saved receipt kept
  that exact subject and class. Compiled HTTP verified the stale review
  granted no access, and a COW branch exercised the same revision refusal
  before a campus Insights appointment. Native rendering was outside this pass.
  [Campus review](../artifacts/beta-polish-local/role-scope-campus-review.png) ·
  [Class and subject review](../artifacts/beta-polish-local/role-scope-subject-review.png) ·
  [Scoped timetable](../artifacts/beta-polish-local/role-scope-viewer.png) ·
  [Browser checks](../artifacts/beta-polish-local/role-scope-browser.json) ·
  [Check output](../artifacts/beta-polish-local/role-scope-checks.txt).

- At 390 px, Chrome created a department role, reviewed its staff coverage,
  and opened published lessons for the reviewed teacher across campuses. Replacing
  that teacher in Organization did not expose lessons for the newly added member.
  Authenticated HTTP rejected a stale staff fingerprint and deletion of a department
  with an active appointment. After revocation, the department could be removed
  and the appointment still appeared in history. An isolated selected world
  replaced an inherited roster with an empty roster, lost the removed teacher's
  lessons and left its source and sibling unchanged. Department results contain
  lesson times and locations without participant records or operating links.
  Native devices and rendered Simulation were unrun.
  [Browser checks](../artifacts/beta-polish-local/department-timetable-browser.json) ·
  [Appointment](../artifacts/beta-polish-local/department-timetable-appointment.png) ·
  [Timetable](../artifacts/beta-polish-local/department-timetable-reader.png) ·
  [Backend checks](../artifacts/beta-polish-local/department-timetable-backend.txt).

- At 390 px, Chrome created a coaching batch with a seminar room, rejected a
  backwards shift, and recovered the exact batch and placement after a dropped
  save reply. After reload, the saved times and Campus Setup room matched.
  Timetable used the shift start and refused generated draft times past its end.
  The compiled HTTP checks covered exact replay, conflicting input, legacy edits
  that omit the shift, explicit clearing, enrollment choices and reuse in an
  inactive future year. In an isolated selected world, creating and revising a
  batch retained the first receipt and left the fixture source and sibling
  unchanged. All 2,167 mobile tests passed. The 61-check backend run passed 60.
  The fresh-founder journey stopped before academic work because its fixture
  lacked a primary restricted-care recipient. An earlier compiled build
  reproduced the same 409. Android, iPhone and iPad rendering were unrun.
  [Browser checks](../artifacts/beta-polish-local/coaching-batch-browser.json) ·
  [Batch review](../artifacts/beta-polish-local/coaching-batch-review.png) ·
  [Timetable](../artifacts/beta-polish-local/coaching-batch-timetable.png) ·
  [HTTP checks](../artifacts/beta-polish-local/coaching-batch-http.txt) ·
  [Selected world](../artifacts/beta-polish-local/coaching-batch-world.txt).

- At 390 px, Student care explained that no recipient was configured, linked to
  Care team, and kept submission unavailable on an unconfigured alternate route.
  Chrome appointed the eligible founder and saved through the primary route.
  The same record displayed “Case owner” for a blank profile and the saved name
  after the profile update. Compiled HTTP separately checked the first
  recipient with database and campus dates one day apart, deduplication across
  roles, and explicit refusal with an empty team. It also passed the earlier
  blocked founder-to-enrollment journey after the fixture explicitly configured
  its care recipient. The selected-world check changed only the branch's route
  count and preserved its recovery and access boundaries. No native device run.
  [Browser checks](../artifacts/beta-polish-local/care-route-browser.txt) ·
  [Setup state](../artifacts/beta-polish-local/care-route-setup-needed.png) ·
  [Named owner](../artifacts/beta-polish-local/care-route-named-owner.png) ·
  [HTTP and world evidence](../artifacts/beta-polish-local/care-route-backend.txt).

- In 390 px Chrome, Add room previewed Bed A through Bed D for a shared room.
  One save created four named places and all four were present after reload.
  The form blocked generation above 26 sleeping places. Authenticated tests
  verified exact replay, denied staff and edit attempts, and protected the
  existing room and furniture records. In a selected Simulation, interruption
  during Bed B rolled back the parent room, beds and receipt. Retrying the same
  command created the four beds once, while the source and sibling had no new
  room. Native device checks are open.
  [Browser checks](../artifacts/beta-polish-local/accommodation-batch-beds-browser.json) ·
  [Room review](../artifacts/beta-polish-local/accommodation-batch-beds-review.png) ·
  [Saved named places](../artifacts/beta-polish-local/accommodation-batch-beds-saved.png) ·
  [HTTP checks](../artifacts/beta-polish-local/accommodation-batch-beds-http.txt) ·
  [Selected world](../artifacts/beta-polish-local/accommodation-batch-beds-world.txt) ·
  [Mobile tests](../artifacts/beta-polish-local/accommodation-batch-beds-mobile.txt).

- In 390 px Chrome, Add room found a canonical hostel room with a full campus
  path and excluded a classroom returned by the same search in the general
  directory. The room type was selected in place. Two individual bed saves
  suggested Bed A and Bed B, then returned to the saved room without a retained
  action warning. Resident search hid the staff fixture by default and showed
  it after explicitly selecting All campus people. No stay was submitted in
  Chrome. Authenticated HTTP tests checked server-side filtering before paging
  and refused direct lookup of an ineligible choice within the scoped search.
  A selected Simulation showed the resident after the branch accepted the
  offer while the source and sibling still excluded that resident from the
  filtered picker. Native device checks are open.
  [Browser checks](../artifacts/beta-polish-local/accommodation-chooser-browser.json) ·
  [Room setup](../artifacts/beta-polish-local/accommodation-chooser-room.png) ·
  [Named beds](../artifacts/beta-polish-local/accommodation-chooser-beds.png) ·
  [Resident picker](../artifacts/beta-polish-local/accommodation-chooser-resident.png) ·
  [HTTP checks](../artifacts/beta-polish-local/accommodation-chooser-http.txt) ·
  [Selected world](../artifacts/beta-polish-local/accommodation-chooser-world.txt) ·
  [Mobile tests](../artifacts/beta-polish-local/accommodation-chooser-mobile.txt).

- Chrome at 390 px distinguished two identically named rooms by campus,
  hostel and place code. It saved a named sleeping place with the exact
  bed asset and read the link back. The room assignment draft retained the
  chosen branch caption, and the default resident results excluded the
  staff fixture. No stay was submitted in the browser. Compiled HTTP
  verified room-code search and exact furnishing lookup within the selected
  room. A captured world verified that renaming its hostel updates room
  search only in that branch. Native devices and rendered Simulation were
  unrun.
  [Browser checks](../artifacts/beta-polish-local/accommodation-caption-browser.json) ·
  [Bed item](../artifacts/beta-polish-local/accommodation-caption-item.png) ·
  [Room assignment draft](../artifacts/beta-polish-local/accommodation-caption-assignment.png) ·
  [Check output](../artifacts/beta-polish-local/accommodation-caption-checks.txt).

- Accommodation in 390 px Chrome switched among Active, Inactive and All
  for two synthetic rooms with the same name. Room code search returned the
  exact room. Searching stays by campus opened the saved arrangement with
  its campus, hostel, room and code. No move-in was recorded. Authenticated
  HTTP verified the matching result counts, a second-page empty result,
  authorized resident readback and denial to an unrelated account. A
  captured world found its renamed hostel in Rooms and in the resident's
  stay without changing source or sibling reads. Native rendering was
  outside this pass.
  [Active rooms](../artifacts/beta-polish-local/accommodation-list-active.png) ·
  [Inactive rooms](../artifacts/beta-polish-local/accommodation-list-inactive.png) ·
  [Saved stay](../artifacts/beta-polish-local/accommodation-list-stay.png) ·
  [Browser checks](../artifacts/beta-polish-local/accommodation-list-browser.json) ·
  [Check output](../artifacts/beta-polish-local/accommodation-list-checks.txt).

- The isolated 390 px Chrome check created hostel eligibility criteria, edited
  the maximum age and verified the saved rules in a room assignment. The review
  switch was required before submission. The accepted stay retained the review
  in history and left move-in unrecorded. Compiled HTTP refused missing, stale
  and wrong-hostel reviews and denied a resident's attempt to edit the rules.
  Exact retries remained valid after a rule change. The copy-on-write check used
  a branch-only hostel rule and verified that the source and sibling retained
  their original rules and stays. Three focused backend and two selected-world
  checks, 2,164 mobile tests, the type checks, the isolated backend build and
  conformance revision 381 passed. Native and rendered Simulation checks remain
  open. [Browser receipt](../artifacts/beta-polish-local/hostel-eligibility-browser.json) ·
  [Hostel setup](../artifacts/beta-polish-local/hostel-eligibility-setup.png) ·
  [Assignment review](../artifacts/beta-polish-local/hostel-eligibility-review.png) ·
  [HTTP tests](../artifacts/beta-polish-local/hostel-eligibility-http.txt) ·
  [Selected-world tests](../artifacts/beta-polish-local/hostel-eligibility-world.txt).

- Campus Setup in 390 px Chrome refused exam seating above general capacity,
  saved both values with AV notes, and reopened the room for a revision. The
  Assessment room chooser and selected-room summary showed the updated exam
  seats and notes. The compiled HTTP checks verified exact creation and replay,
  legacy edits, validation and staff denial. Owning-service tests refused a
  two-candidate exam with one configured seat despite a general capacity of 50.
  A new reviewed scheduling request succeeded after the owner increased the exam
  limit. Exact retries retained the first refusal. The COW tests verified room
  edits and schedule amendments in one selected Simulation with source and
  sibling unchanged. Migration 307 and conformance revision 373 were checked.
  Native device checks are open.
  [Browser checks](../artifacts/beta-polish-local/room-exam-setup-browser.json) ·
  [Place editor](../artifacts/beta-polish-local/room-exam-setup-place.png) ·
  [Assessment](../artifacts/beta-polish-local/room-exam-setup-assessment.png) ·
  [HTTP and examination tests](../artifacts/beta-polish-local/room-exam-setup-http.txt) ·
  [Isolated world](../artifacts/beta-polish-local/room-exam-setup-world.txt) ·
  [Mobile tests](../artifacts/beta-polish-local/room-exam-setup-mobile.txt).

- The exam room follow-up used two synthetic rooms named **Seminar Hall** in
  the East and West wings of one campus. At 390 px Chrome distinguished
  both Planning choices and showed the full selected caption below the
  picker. Exam day and revision review showed the exact wing and room code.
  A reviewed change returned to the same sitting with its one frozen
  candidate and new invigilator confirmation still pending. Authenticated
  HTTP verified that the staff account did not receive the administrator’s
  room catalogue or gain revision access. A real COW branch renamed one
  wing without changing the source or sibling captions. No native or
  rendered Simulation check was run.
  [Browser checks](../artifacts/beta-polish-local/exam-room-path-browser.json) ·
  [Room picker](../artifacts/beta-polish-local/exam-room-path-picker.png) ·
  [Revision review](../artifacts/beta-polish-local/exam-room-path-review.png) ·
  [Revised sitting](../artifacts/beta-polish-local/exam-room-path-revised.png) ·
  [Check output](../artifacts/beta-polish-local/exam-room-path-checks.txt).

- Campus Setup in 390 px Chrome created an individually tracked item on the
  isolated preview, saved its serial number, maker, model and all four calendar
  dates, found it by serial after reload and cleared expiry. Compiled HTTP tests
  verified exact persistence, preservation on older-client edits, rejection of
  invalid dates and pooled serials, stale revisions, staff denial and duplicate
  retained saves. The owning-service PostgreSQL test
  edited a captured item's inspection date in one Simulation and confirmed the
  source and sibling still had the original date and revision. Migration 306
  and Simulation conformance revision 370 were verified. Native device checks are open. The fields do not trigger inspection
  notifications.
  [Browser checks](../artifacts/beta-polish-local/equipment-details-browser.json) ·
  [Editor](../artifacts/beta-polish-local/equipment-details-editor.png) ·
  [Dates](../artifacts/beta-polish-local/equipment-details-dates.png) ·
  [List](../artifacts/beta-polish-local/equipment-details-list.png) ·
  [HTTP tests](../artifacts/beta-polish-local/equipment-details-http.txt) ·
  [Isolated world](../artifacts/beta-polish-local/equipment-details-world.txt) ·
  [Mobile tests](../artifacts/beta-polish-local/equipment-details-mobile.txt).

- The isolated 8082 Chrome preview at 390 px distinguished two Room 101 options
  by their campus, parent path and room code. Campus Setup found the saved item
  by wing and serial and excluded it when searching for the other room.
  Resources Catalogue found the same item by room code and tag and kept item
  search above the resource-type disclosure. The mobile suite passed 2,192 tests,
  mobile typecheck and Expo web export passed, and the existing Simulation
  conformance lock verified. Native device checks remain open.
  [Browser checks](../artifacts/beta-polish-local/equipment-location-browser.json) ·
  [Campus Setup](../artifacts/beta-polish-local/equipment-location-campus.png) ·
  [Resources Catalogue](../artifacts/beta-polish-local/equipment-location-resources.png).

- Chrome at 390 px found the exact Resources item by room code, opened its
  qualified location and selected another copy by serial in Issue. Submitting
  search applied it directly, and changing campus still protected unsubmitted
  text. No browser loan was created. The compiled API passed 13 checks,
  including item-search permissions, campus scoping and pagination. Six
  copy-on-write checks passed. Resources Items and Issue saw a renamed campus
  only in its selected world. Mobile and backend typechecks, backend build,
  Expo web export and conformance revision 467 passed. Native devices were
  outside this pass.
  [Browser checks](../artifacts/beta-polish-local/resource-location-browser.json) ·
  [Item](../artifacts/beta-polish-local/resource-location-item.png) ·
  [Issue](../artifacts/beta-polish-local/resource-location-issue.png).

- In 390 px Chrome, Today and Work shared the branch through the tab bar.
  Repairs, managed Resources, institution Insights and Timetable planning
  inherited the selection. The published agenda opened on the same branch.
  Clearing it in the agenda restored All campuses in Work. Successful
  loopback API responses used the selected branch. The mobile tests cover
  exact links, invalid selections and scope handling. This client change
  stores a filter in the authenticated shell, scoped by account, institution
  and selected environment, and uses the same branch queries in either world.
  It adds no storage or API effects. The browser journey used the isolated
  fixture database. No fresh Simulation browser or native device pass ran.
  [Browser checks](../artifacts/beta-polish-local/shared-campus-browser.json) ·
  [Repairs](../artifacts/beta-polish-local/shared-campus-repairs.png) ·
  [Work](../artifacts/beta-polish-local/shared-campus-work-all.png) ·
  [Mobile tests](../artifacts/beta-polish-local/shared-campus-mobile.txt).

- Chrome at 390 px selected a campus on Today, checked that only its published
  session was shown, and followed All work into that branch. Switching Work to
  the other branch changed the known repair results while keeping the report
  with no linked location. The authenticated tests verified matching attention
  totals, branch-scoped published sessions, participant limits and invalid campus
  rejection. Related Facilities, Resources and Accommodation isolated-world
  regressions passed. This pass verified the workspace selector on the isolated
  browser, with no native device or complete per-source Simulation tour.
  [Browser checks](../artifacts/beta-polish-local/workspace-campus-browser.json) ·
  [Today](../artifacts/beta-polish-local/workspace-campus-today.png) ·
  [Work](../artifacts/beta-polish-local/workspace-campus-work.png) ·
  [Backend checks](../artifacts/beta-polish-local/workspace-campus-http.txt) ·
  [Domain worlds](../artifacts/beta-polish-local/workspace-campus-domain-world.txt) ·
  [Mobile tests](../artifacts/beta-polish-local/workspace-campus-mobile.txt).

- The published activity agenda carried the selected campus from planning in
  390 px Chrome. Two published fixture sessions in identically named rooms
  displayed distinct campus labels. Changing the date preserved the selected
  campus, and All campuses restored both sessions. The compiled HTTP checks
  verified dated class placement, totals, pagination, and assigned-user scope.
  An isolated-world publication moved a draft to the other branch and appeared
  only in that world's filtered agenda. Physical devices and the relationship
  timetable were outside this check.
  [Browser checks](../artifacts/beta-polish-local/published-timetable-campus-browser.json) ·
  [Screenshot](../artifacts/beta-polish-local/published-timetable-campus.png) ·
  [Backend checks](../artifacts/beta-polish-local/published-timetable-campus-http.txt) ·
  [Isolated world](../artifacts/beta-polish-local/published-timetable-campus-world.txt) ·
  [Mobile tests](../artifacts/beta-polish-local/published-timetable-campus-mobile.txt).

- The 390 px Chrome journey selected a campus in Insights, opened the exact
  branch snapshot, retained it on reload, switched to an empty branch and
  restored the institution-wide counts. Coverage review applied the same
  selector. The compiled authenticated tests checked branch class and staff
  counts, register scope, fee totals, empty-campus behavior and access denials.
  The Fees screen retains its existing beta gate. This pass did not exercise
  branch Insights against a running Simulation or a native device.
  [Browser checks](../artifacts/beta-polish-local/insights-campus-browser.json) ·
  [Screenshot](../artifacts/beta-polish-local/insights-campus.png) ·
  [Backend checks](../artifacts/beta-polish-local/insights-campus-http.txt) ·
  [Mobile tests](../artifacts/beta-polish-local/insights-campus-mobile.txt).

- Chrome at 390 px filtered the timetable planning list to each branch,
  retained the week and selected campus when returning from a plan, and restored
  both plans under All campuses. The browser fixture created drafts only.
  The compiled authenticated check exercised linked rooms, unlinked online plans,
  dated class reassignment, counts before pagination and access denial. In a
  copy-on-write world, moving a draft to another campus changed the filter result
  only in that world. The source and sibling kept the original placement.
  [Browser checks](../artifacts/beta-polish-local/timetable-campus-browser.json) ·
  [Planning screenshot](../artifacts/beta-polish-local/timetable-campus.png) ·
  [Backend checks](../artifacts/beta-polish-local/timetable-campus-http.txt) ·
  [Isolated world](../artifacts/beta-polish-local/timetable-campus-world.txt) ·
  [Mobile tests](../artifacts/beta-polish-local/timetable-campus-mobile.txt).

- The Repairs and Resources page-level Campus filters apply before pagination.
  In the 390 px Chrome preview, switching branches hid the other branch's
  repair and tagged resource. All campuses restored the resource, and a new
  repair inherited the list's branch in its place picker. Compiled HTTP tests
  verified linked-place and linked-item repair totals, unlinked reports under
  All campuses, loan and question counts, inventory tag search and denial of a
  branch filter to a borrower without operator access. The older borrowing
  smoke assertion now verifies the provisioned founder's Work Profile and
  compares against its baseline to detect unintended scaffolding.
  [Browser checks](../artifacts/beta-polish-local/branch-list-browser.json) ·
  [Repairs](../artifacts/beta-polish-local/branch-list-repair.png) ·
  [Resources](../artifacts/beta-polish-local/branch-list-resource.png) ·
  [HTTP checks](../artifacts/beta-polish-local/branch-list-http.txt) ·
  [Isolated worlds](../artifacts/beta-polish-local/branch-list-world.txt) ·
  [Mobile tests](../artifacts/beta-polish-local/branch-list-mobile.txt).

- Chrome at 390 px filtered the Repair place picker, Repair item picker and
  Resource issue picker to the selected campus. Two identically named rooms
  showed their campus and parent path. The repair description survived both
  picker interactions. The test selected an exact copy and submitted neither
  a repair nor a loan. [Browser checks](../artifacts/beta-polish-local/branch-picker-browser.json) ·
  [Repair picker](../artifacts/beta-polish-local/branch-picker-repair.png) ·
  [Resource picker](../artifacts/beta-polish-local/branch-picker-resource.png).
- The authenticated HTTP regression passed branch filtering before pagination,
  exact deep-link reads, matching by parent path and rejection of an invalid
  campus filter. The surrounding HTTP run passed 19 of 20. Its older lending
  journey's zero-staff assertion observed one staff record on both builds.
  The six Facilities, Accommodation and Resources isolated-world tests and
  2,147 mobile tests passed. The picker changes received browser verification.
  [HTTP suite](../artifacts/beta-polish-local/branch-picker-http.txt) ·
  [Earlier-build comparison](../artifacts/beta-polish-local/branch-picker-earlier-build.txt).

- Chrome at 390 px opened App feedback from the toolbar and Profile. It kept the
  draft after a lost reply, retried the same submission and displayed the exact
  multiline text once in the Company inbox. The reporter received 403 when
  requesting the inbox. [Browser evidence](../artifacts/beta-polish-local/feedback-browser.txt) · [HTTP test](../artifacts/beta-polish-local/feedback-http.txt).
- Chrome selected a newly saved branch, distinguished two identically named floors
  by their parent paths, saved exact place details, and used Save and add another.
  Device approval returned 201, showed the source and released the setup lock.
  [Browser checks](../artifacts/beta-polish-local/campus-setup-browser.json) · [Screenshot](../artifacts/beta-polish-local/device-approval.png).
- The source receipt follow-up on isolated 8082 dropped the approval response
  after the server committed. Chrome reloaded twice, reconciled the discard as
  already committed, verified the original receipt through a GET and paused
  that exact source. The browser counted one approval POST. Eleven compiled HTTP
  checks covered duplicate delivery, changed input, denied access, stale
  historical receipts, and discard before dispatch. Ten PostgreSQL integration
  checks included capture of a branch-only source and receipt, with the source
  database and sibling unchanged. All 2,200 mobile tests, both typechecks,
  compiled backend, Expo web export and conformance revision 477 passed. There
  was no schema change. Native devices, rendered Simulation and shared Live
  were outside this run.
  [Browser evidence](../artifacts/beta-polish-local/source-receipt-browser.json) ·
  [Recovered source](../artifacts/beta-polish-local/source-receipt-recovered.png) ·
  [Check output](../artifacts/beta-polish-local/source-receipt-checks.txt).
- HTTP tests saved four employment checks in one revision, assigned an authorized
  responsibility to the founder and to an active staff record without a login,
  and verified approval, pause and revocation receipts for a source.
  [HTTP tests](../artifacts/beta-polish-local/setup-and-staff-http.txt).

- An Accommodation-linked room moved within its campus and retained its identity
  and updated breadcrumb. An invalid change returned 422. The operating-domain
  run passed 22 checks, and the Expo source suite passed 2,139. Both type checks
  and the Simulation conformance check passed. These checks did not exercise a
  running Simulation with the changed room hierarchy.
  [Operating-domain tests](../artifacts/beta-polish-local/operations-http.txt) · [Expo tests](../artifacts/beta-polish-local/mobile-test-summary.txt) · [Type and conformance checks](../artifacts/beta-polish-local/type-and-conformance.txt).

Both Responsibilities and Invitations opened Add staff member in Chrome. Staff
onboarding created a person, Work Profile and primary campus placement in one
transaction. A lost response followed by a page reload recovered the original
receipt. The existing-person path reused the selected identity and its reviewed
revision. Neither path issued an invitation. The compiled API rejected a foreign
campus, stale person and changed retry, and left zero partial records after the
failed campus selection. The isolated copy-on-write test created and attached
people in one world, recovered the exact receipt and confirmed the source and
sibling stayed unchanged.
[Journey](../artifacts/beta-polish-local/staff-intake-browser.json) · [Screenshot](../artifacts/beta-polish-local/staff-intake-form.png) · [HTTP checks](../artifacts/beta-polish-local/staff-intake-http.txt) · [Simulation checks](../artifacts/beta-polish-local/staff-intake-world.txt).
The mobile regression suite passed 2,141 checks, including receipt path scoping
and missing contact email on older responses. [Mobile test summary](../artifacts/beta-polish-local/staff-intake-mobile.txt).

The isolated preview applied migration 305 and exercised seminar halls,
dining halls, clinics, server rooms and parking. The class location service
rejected dining and generic room choices and retained the accepted
teaching space. The Simulation suite created and placed a class in a seminar
hall inside one world. The source and sibling stayed unchanged.
[HTTP tests](../artifacts/beta-polish-local/place-kinds-http.txt) · [Simulation tests](../artifacts/beta-polish-local/place-kinds-world.txt) · [Map contract tests](../artifacts/beta-polish-local/place-kinds-contracts.txt).

Chrome at 390 px created a nested seminar hall using Save and add another and
immediately picked it as a class home room. The test verified the full
breadcrumb after selection, checked exact readiness counts on two branches
including an empty branch, and followed the empty branch to its own Campus
Setup view. The mobile suite passed 2,143 checks and both type checks passed.
[Browser checks](../artifacts/beta-polish-local/place-kinds-browser.json) · [Home room](../artifacts/beta-polish-local/home-room-picker.png) · [Readiness](../artifacts/beta-polish-local/campus-readiness.png) · [Mobile suite](../artifacts/beta-polish-local/place-kinds-mobile.txt).

Chrome at 390 px searched for one of two Floor 1 records, added two
classrooms to the exact result and returned to its expanded branch. The
second entry kept the parent and cleared the first room's code and capacity.
The hierarchy displayed both rooms' saved details and stayed open after
returning from Edit. The 2,197 mobile tests and ten compiled retained-write
HTTP checks passed. Mobile typecheck, web export and the existing conformance
lock passed. Native devices were unrun.
[Browser checks](../artifacts/beta-polish-local/place-tree-continuity-browser.json) ·
[Search action](../artifacts/beta-polish-local/place-tree-continuity-search.png) ·
[Saved rooms](../artifacts/beta-polish-local/place-tree-continuity-saved.png).

Academic Structure creates the class and reviewed initial placement in one
transaction. The isolated compiled HTTP suite verified exact receipt recovery,
single-campus defaults, leaving a class unplaced when there are several
campuses, and rollback when an ineligible room is submitted directly. The
selected-world suite recovered a class and its home room inside one branch and
verified both records were absent in the source and sibling namespaces.
Chrome at 390 px reviewed the exact campus and room, recovered a lost reply
after a reload, and opened the exact saved placement in Campus Setup.
[Compiled HTTP](../artifacts/beta-polish-local/academic-placement-http.txt) · [Simulation](../artifacts/beta-polish-local/academic-placement-world.txt) · [Mobile regressions](../artifacts/beta-polish-local/academic-placement-mobile.txt) · [Browser evidence](../artifacts/beta-polish-local/academic-placement-browser.json) · [Review screenshot](../artifacts/beta-polish-local/academic-class-review.png).

Chrome at 390 px confirmed that Campus Setup refused to deactivate a current
class home room without retaining a failed save. The room could still be
renamed, and the class list found its full campus and wing caption by code.
Clearing the home room in a new effective placement allowed deactivation and
kept the original campus binding for the historical record. Compiled HTTP
also refused a non-teaching type, a virtual campus change, and deactivation
against a future placement. An intentionally ineligible legacy link stayed
visible for review. A selected COW branch refused the incompatible edit
while source and sibling rooms remained unchanged. Native rendering was
outside this pass.
[Blocked edit](../artifacts/beta-polish-local/home-room-protection-blocked.png) ·
[Room search](../artifacts/beta-polish-local/home-room-protection-qualified.png) ·
[Browser checks](../artifacts/beta-polish-local/home-room-protection-browser.json) ·
[Check output](../artifacts/beta-polish-local/home-room-protection-checks.txt).

Academic Structure also supports a reviewed grade-by-section batch. The isolated
compiled API refused duplicate input, an oversized matrix, changed retries, and a
batch containing an existing class. A failed batch left no partial rows. The
selected-world suite recovered a four-class batch with campus placements and
confirmed the source and sibling stayed unchanged. The mobile suite passed
2,145 checks.
Chrome at 390 px reviewed nine grades and four sections, lost the first
save response, recovered the same receipt after reload, and showed all 36
classes on the selected branch and in the catalogue.
[Compiled API](../artifacts/beta-polish-local/class-matrix-http.txt) · [Simulation](../artifacts/beta-polish-local/class-matrix-world.txt) · [Mobile checks](../artifacts/beta-polish-local/class-matrix-mobile.txt) · [Browser evidence](../artifacts/beta-polish-local/class-matrix-browser.json) · [Review screenshot](../artifacts/beta-polish-local/class-matrix-review.png).

Campus Setup imports up to 100 spaces or equipment rows per batch from a UTF-8
CSV file or pasted text. Use the column order shown in the form. Leave optional
capacity, parent code, place code and asset tag cells empty as appropriate.
Parent codes may reference another row in the same import. Equipment type codes
must already exist in the institution. Individual items require one unique tag
per row. A pooled row records its reviewed quantity.

The isolated HTTP suite verified authorization, retained-write discard, an
out-of-order Building → Floor → Room import, exact receipt recovery, changed
retries and full rollback after an invalid equipment row. The copy-on-write
test saved both imports in one world and confirmed the original workspace and
sibling held neither import. The Expo suite passed 2,147 checks.
Chrome at 390 px picked a CSV file, reviewed three linked places, recovered
the original receipt after losing the save reply and reloading, and imported
two equipment rows from pasted CSV. An authenticated request on the same
isolated preview saved 100 unique rooms under the selected parent.
[Compiled API](../artifacts/beta-polish-local/setup-csv-http.txt) · [Simulation](../artifacts/beta-polish-local/setup-csv-world.txt) · [Expo tests](../artifacts/beta-polish-local/setup-csv-mobile.txt) · [Browser evidence](../artifacts/beta-polish-local/setup-csv-browser.json) · [Places review](../artifacts/beta-polish-local/setup-csv-spaces-review.png) · [Equipment confirmation](../artifacts/beta-polish-local/setup-csv-equipment-saved.png).

The CSV follow-up used the isolated 8082 development preview at 390 px. Chrome
downloaded both blank templates and verified their filenames and exact headers.
It uploaded three place rows out of dependency order, corrected a floor name
in the editor, and showed the updated building and floor path before save. Chrome
recovered the same receipt after a lost response and reload. It then pasted and
saved two equipment rows. An authenticated request confirmed the existing
100-row limit permits a complete batch. The templates reuse local file downloads
on web and the existing share sheet adapter on mobile. Native sharing was not run.
[Browser checks](../artifacts/beta-polish-local/setup-csv-template-browser.json) ·
[Template screen](../artifacts/beta-polish-local/setup-csv-template.png) ·
[Corrected review](../artifacts/beta-polish-local/setup-csv-template-review.png) ·
[Equipment confirmation](../artifacts/beta-polish-local/setup-csv-template-equipment-saved.png) ·
[Type, suite, export and conformance checks](../artifacts/beta-polish-local/setup-csv-template-checks.txt).

**Campus Setup and Resources catalogue, 16 December 2026.** The local Expo
preview on port 8082 used isolated institutions and the supplied asset-type
CSV. A fresh catalogue went from 0 to 71 types in one confirmed POST (201).
After reopening, all six fields matched for every row, with 20 individually
tracked types and 51 pooled types. The type import created zero equipment
records. Re-selecting a file whose codes already existed opened the matching
types without a write. Selecting it from Equipment identified the intended
import. The tests did not inspect or change the customer's hosted data.
[Import and readback](../artifacts/beta-polish-local/campus-catalogue/final-import.json) ·
[Review](../artifacts/beta-polish-local/campus-catalogue/53-reviewed.png) ·
[Result](../artifacts/beta-polish-local/campus-catalogue/56-import-results.png) ·
[Repeated file](../artifacts/beta-polish-local/campus-catalogue/23-duplicate.png) ·
[Wrong import](../artifacts/beta-polish-local/campus-catalogue/27-wrong-file.png).

In a second local institution, the same 71 types remained visible after
switching campuses. Two separately imported equipment records belonged to
North Campus only. Searching for `ART-KEYBOARD` found Digital Piano and its
linked item. The browser walk checked both catalogue entry points, pagination,
back navigation, individual and pooled forms, places, campus settings,
connections, setup activity, class locations and staff placements. The local
screenshots cover 393 × 852 dark, 320 × 700 light and 1280 × 800 desktop.
The recorded navigation passes had no horizontal overflow, blocked origins or
page errors. Child editor checks covered navigation and form controls.
Save behaviour was only exercised for the imports in this browser pass.
[Overview](../artifacts/beta-polish-local/campus-catalogue/11-overview.png) ·
[Search](../artifacts/beta-polish-local/campus-catalogue/13-code.png) ·
[Linked item](../artifacts/beta-polish-local/campus-catalogue/26-linked.png) ·
[Other campus](../artifacts/beta-polish-local/campus-catalogue/51-south-detail.png) ·
[Catalogue checks](../artifacts/beta-polish-local/campus-catalogue/browse-result.json) ·
[Child screens](../artifacts/beta-polish-local/campus-catalogue/child-pages.json) ·
[Controls and campus scope](../artifacts/beta-polish-local/campus-catalogue/scope-controls.json).

The full mobile suite passed 2,370 tests. Mobile and backend TypeScript checks,
web and iOS Expo exports, the six conformance tests and the revision 563 lock
check passed. The shared screens retain the selected environment, existing
permissions, retained requests and service routes. The conformance registry
now includes the inventory and place UI dependencies and their test evidence.
All 23 isolated PostgreSQL checks passed across campus setup and retained
resource writes, including denied requests, duplicate prevention, replay and
Simulation isolation from Live and a sibling. Mounted tests exercise theme
variants with controlled dependencies. The lock check does not close wider
Simulation evidence gaps, including institution setup realtime delivery.
No hosted deployment, native picker, device installation, native UI tour or
Simulation browser tour was performed for this redesign. Git checks remain
deferred under the protected worktree rule.
[Build and suite output](../artifacts/beta-polish-local/campus-catalogue/checks.txt) ·
[Database checks](../artifacts/beta-polish-local/campus-catalogue/backend-integration.json).

The follow-up equipment conflict review was exercised at 393 × 852 with a
synthetic campus. A saved asset tag and a repeated tag in the file both blocked
confirmation. Changing one tag and skipping the other enabled a single
confirmed POST (201) for the selected two rows. Fresh readback confirmed the
two new tags and the original equipment ID. The mounted regression also
covers restoring a skipped row and retaining resolved rows when editing CSV.
Mobile TypeScript and the revision 564 conformance lock passed. Server
uniqueness, permission and batch atomicity were unchanged.
[Conflict screen](../artifacts/beta-polish-local/campus-catalogue/58-equipment-conflicts.png) ·
[Resolved review](../artifacts/beta-polish-local/campus-catalogue/59-equipment-conflicts-reviewed.png) ·
[Browser receipt](../artifacts/beta-polish-local/campus-catalogue/equipment-conflicts.json).

The icon and list redesign was verified at 393 × 852 in the local preview.
A synthetic resource type saved a custom icon and read it back after reopening
the editor. Resetting to Automatic cleared the saved choice. A second fixture
used a deliberate override to verify the same icon on a lending item and its
linked repair. The repair list showed the urgent and waiting labels in their
respective colors. No production data was used.
[Equipment](../artifacts/beta-polish-local/campus-catalogue/61-equipment-icons.png) ·
[Icon picker](../artifacts/beta-polish-local/campus-catalogue/62-icon-picker.png) ·
[Resource types](../artifacts/beta-polish-local/campus-catalogue/64-resource-type-icons.png) ·
[Repairs](../artifacts/beta-polish-local/campus-catalogue/65-facility-icons.png) ·
[Lending](../artifacts/beta-polish-local/campus-catalogue/66-lending-icons.png).

Mobile TypeScript, 2,371 mobile tests, 45 release checks and conformance
revision 565 passed. The 37 isolated PostgreSQL and HTTP integration checks
include icon save, preservation when an older client omits the field, explicit
reset, stale revision and permission rejection. Migration 349 is additive.
The optional field uses the existing institution and selected-world connection,
resource editor review and revision. The maintained Simulation conformance
lock includes the changed UI and checks. Existing historical snapshot acceptance
and a complete Simulation browser tour remain unverified.

In the local 393 × 852 browser preview, Class locations and Staff
placements opened their owning forms with South Campus preselected. The
header Back control returned to the same campus and placement section from
both forms. A second fixture with no classes opened class creation from the
empty list and returned to it. The Add people download contained only the four expected CSV
headers, and the import parser mapped a synthetic populated row. The browser
navigation and download issued no writes. Mobile TypeScript, all 2,373 mobile
tests, 11 container guards and the revision 566 conformance lock passed.
[Class locations](../artifacts/beta-polish-local/campus-catalogue/placement-before-classes.png) ·
[Empty class locations](../artifacts/beta-polish-local/campus-catalogue/placement-empty-classes.png) ·
[Staff placements](../artifacts/beta-polish-local/campus-catalogue/placement-before-people.png) ·
[Add people](../artifacts/beta-polish-local/campus-catalogue/placement-people-template.png) ·
[Browser checks](../artifacts/beta-polish-local/campus-catalogue/placement-create-and-template.json).

The Add people chooser was exercised at 393 × 852 with a synthetic
administrator. All three options opened their existing forms and returned
to the chooser with Back. The staff form offered Existing person and the
importer still downloaded the People CSV template. The test issued no writes.
The existing import route remains valid for retained import requests.
[Chooser](../artifacts/beta-polish-local/campus-catalogue/people47-add-options.png) ·
[Browser checks](../artifacts/beta-polish-local/campus-catalogue/people47-chooser-browser.json).

The [earlier upload recovery run](../artifacts/beta-polish-local/resource-type-csv-browser.json),
[previous simulator screenshot](../artifacts/beta-polish-local/campus-polish-ios/equipment-redesign.png)
and [older browser checks](../artifacts/beta-polish-local/campus-polish-redesign/evidence.json)
cover the superseded layout only.

The following local Timetable pass used the in-app browser at 393 × 852 with a
synthetic institution. The planning list, activity form, academic year,
closures, Daily Plan, recurring draft and teaching targets were inspected.
The activity form now groups its decisions and the planning list separates
creation, navigation and filters. Choice menus have an inset chevron and visible
labels where needed; empty closures and teaching-target states are explicit.
Selecting an activity type and a recurring timetable day worked without saving.
Examples were added to Timetable text inputs, with visible labels retained.
In the browser, entering and clearing an activity title restored its example;
selecting and clearing a class or batch returned to the unselected state.
Dark-mode segmented controls now show the selected surface distinctly.
Wording uses institution-neutral labels for closures and class or batch where
the underlying academic selector supports both. The published schedule and one
synthetic activity detail were also viewed; no domain record was changed.
The screenshots are local visual evidence, not native-device acceptance; other
Timetable states and child screens still require review.
[Plans](../artifacts/beta-polish-local/timetable-current/plans-redesigned.jpg) ·
[Activity](../artifacts/beta-polish-local/timetable-current/activity-examples-selected.jpg) ·
[Dropdown](../artifacts/beta-polish-local/timetable-current/dropdown-inset.jpg) ·
[Academic year](../artifacts/beta-polish-local/timetable-current/year-after.jpg) ·
[Activity detail](../artifacts/beta-polish-local/timetable-current/activity-detail.jpg)

A further in-app phone-width review opened an existing synthetic activity draft
and its publication review without publishing it. The detail has one primary
action; the active review removes duplicate actions and uses a shorter
participant summary. Focused tests cover named people, groups, class/batch,
course enrolment and lab-batch wording, including an unavailable class label.
The user can return to the draft; type checking and 22 schedule policy tests
passed. The populated Daily Plan and other role-specific timetable states
remain to be visually inspected.
[Publication review](../artifacts/beta-polish-local/timetable-current/publish-review-simplified.jpg)

Another in-app phone-width pass inspected the activity editor and review. A
compact weekday picker and participant checkboxes replaced navigation-shaped
selection rows. Search, select/deselect and checked accessibility states were
exercised. An unsaved test edit with an open-ended weekly schedule and online
link showed its days, date range and location accurately in review, then was
discarded. Empty-title feedback appeared beside Review. Date, location and
roster summaries have focused tests; 27 Timetable and theme tests passed.
The shared search focus treatment was inspected in dark web mode; native and
light-mode rendering of that change remain unverified.
[Weekly review](../artifacts/beta-polish-local/timetable-current/online-weekly-review.jpg) ·
[Weekdays](../artifacts/beta-polish-local/timetable-current/weekdays.jpg) ·
[People picker](../artifacts/beta-polish-local/timetable-current/participant-picker.jpg)

The next phone-width visual pass kept the existing grouped Plans list surface
at the owner's request, and used open divider-separated facts and unboxed
informational copy for the activity detail and review. Status words remain
visible; the list uses theme semantic colors for published and cancelled
states. Editable controls, warnings and the Live/Simulation action colors keep
their existing treatment. The owner can review the result in the local preview;
this is not visual acceptance of every theme or device.
[Open activity review](../artifacts/beta-polish-local/timetable-current/open-review.jpg) ·
[Plans surface](../artifacts/beta-polish-local/timetable-current/plans-surface.jpg)

The Daily Plan was inspected in the in-app phone view using an isolated
synthetic institution and two periods from the applicable published repeating
schedule; this was the fallback shown before a one-day plan existed. Periods now
share one borderless surface; the date and context selectors use opt-in filled
controls with a visible keyboard focus outline. Light and dark web appearances,
date focus and switching between two classes were observed. No Daily Plan was
created or published in that initial pass. Mobile type checking and 34 focused
schedule, temporal and theme tests passed. Native rendering was not checked.
[Dark Daily Plan](../artifacts/beta-polish-local/timetable-current/daily-surface-dark.jpg) ·
[Light Daily Plan](../artifacts/beta-polish-local/timetable-current/daily-surface-light.jpg) ·
[Date field focus](../artifacts/beta-polish-local/timetable-current/daily-surface-light-focus.jpg)

A subsequent local phone-width pass created a synthetic Daily Plan draft and
visually checked the draft, period validation and review states. The synthetic
draft was retained; it was not published. This does not establish native-device
behavior.
[Draft](../artifacts/beta-polish-local/timetable-current/daily-draft-after.jpg) ·
[Period validation](../artifacts/beta-polish-local/timetable-current/daily-period-validation.jpg) ·
[Review](../artifacts/beta-polish-local/timetable-current/daily-review.jpg)

The grouped Schedule settings and its five icons were checked in the in-app
phone preview at 393 × 852. Separate invalid-form alerts were observed for
Academic Year and closure forms; no closure was published. Mobile type
checking and 27 focused tests passed. Native rendering was not checked.
[Schedule settings](../artifacts/beta-polish-local/timetable-current/settings-icons.jpg) ·
[Academic Year validation](../artifacts/beta-polish-local/timetable-current/year-validation.jpg) ·
[Closure validation](../artifacts/beta-polish-local/timetable-current/closure-validation.jpg)

Attendance was checked at 393 × 852 in the in-app browser with a synthetic
owner: the landing page, empty registers, date navigation, opening the filter
and empty patterns. This pass changed only wording in patterns; no registers
were opened and no records changed. Mobile type checking and 95 focused
attendance tests passed. Populated, review and role-specific views and native
rendering were not checked in that pass.
[Register filter](../artifacts/beta-polish-local/timetable-current/attendance-filter.jpg) ·
[Empty patterns](../artifacts/beta-polish-local/timetable-current/attendance-patterns.jpg)

A subsequent pass viewed a populated synthetic coaching register at 393 × 852
and checked the shared Attendance date row's 8-point gaps. At 320 × 700 the
register list wrapped without clipping; the preview was restored to 393 × 852.
No attendance was marked or submitted. Mobile type checking and 33 focused
tests passed. Native rendering was not checked.
[Date controls](../artifacts/beta-polish-local/timetable-current/attendance-date-separated.jpg) ·
[Narrow register list](../artifacts/beta-polish-local/timetable-current/attendance-date-320.jpg)

The browser view of the refined attendance rows shows subtle semantic tint for
unselected choices, a checkmark and border for the selected choice, and no
redundant editable status. Read-only status is retained in code but was not
runtime tested. The synthetic marks remain unsaved; neither save nor submit was
clicked.
[Selected attendance choice](../artifacts/beta-polish-local/timetable-current/attendance-refined-selected.jpg)

The compact academic register roster was checked in a synthetic 393 × 852
browser session. One learner was marked, reopened by identity, changed, given a
note, closed and reopened with the note preserved. The original tab's two
unsaved marks survived fast refresh; neither save nor submit was clicked.
Mobile type checking and 69 focused tests, including three mounted tests,
passed. This covers the academic register only: native screen readers, larger
real rosters and wider domain integrations were not verified.
[In progress](../artifacts/beta-polish-local/timetable-current/attendance-avatar-in-progress.jpg) ·
[Marked learner](../artifacts/beta-polish-local/timetable-current/attendance-avatar-marked.jpg)

An isolated local class with 50 synthetic learners and 50 generated, cropped
portraits was checked at 393 px using an explicit local-only photo-preview
flag. The roster displays eight learners per page; the initial authenticated
API read returned 50 learners and `can_mark: true`. This is a fixture preview,
not real avatar delivery, and provides no production or native-device proof.
A later Fast Refresh remounted the original tab and lost its two unsaved
synthetic marks; nothing was submitted.
The latest browser pass showed five manually marked, unsaved learners with
photo status rings and roll labels. Two sequential marks and opening an avatar
settled without overlapping layout; the current card remained open with its
note closed and no Done button. The disclosure opening visibly transitioned,
but next-mark reflow remains immediate and the full motion requirement is open.
Mobile type checking and 70 focused tests passed. No marks were submitted.
[Earlier photo preview](../artifacts/beta-polish-local/timetable-current/attendance-photo-preview.jpg) ·
[Latest photo preview](../artifacts/beta-polish-local/timetable-current/attendance-photo-final.jpg)

A later Attendance pass kept eight learners per page. Six mounted tests and
mobile type checking passed for the measured inert spacer, reduced-motion path
and rapid-mark fencing. In the browser, two successive synthetic marks settled
into a separated layout; no video, frame-rate or native verification was done.
The user chose to retain pagination and then move on; automatic page advance
was not implemented and remains open. Nothing was submitted. The earlier
screenshots above are historical evidence of their respective passes.

At 393 × 852, the Resources issue page showed clear help when management
permission was confirmed absent (`can_manage: false`), rather than offering a
retry; load failures still retain Retry. Mobile type checking and 12 focused
Resources tests passed. The privileged issue flow was not checked in this pass.
[Resources permission state](../artifacts/beta-polish-local/timetable-current/resources-issue-permission.jpg)

At phone width, the People Classes and Students lists were visually checked
before and after applying the shared inset, borderless grouped surface. The
Students view used the isolated 50-person synthetic roster. No records changed.
Seven focused class, campus and theme tests and mobile type checking passed;
native rendering was not checked.
[Classes before](../artifacts/beta-polish-local/timetable-current/people-class-list-before.jpg) ·
[Classes after](../artifacts/beta-polish-local/timetable-current/people-class-list-after.jpg) ·
[Students before](../artifacts/beta-polish-local/timetable-current/people-student-list-before.jpg) ·
[Students after](../artifacts/beta-polish-local/timetable-current/people-student-list-after.jpg)

The approved contacts list in Messages was visually checked at phone width with
a synthetic teacher before and after grouping the contacts into an inset
surface. No messages were sent. Mobile type checking and 21 focused
message/theme tests passed; native rendering was not checked.
[Contacts before](../artifacts/beta-polish-local/timetable-current/message-contact-before.jpg) ·
[Contacts after](../artifacts/beta-polish-local/timetable-current/message-contact-after.jpg)

The New update form was checked in the phone-width local preview with a
synthetic account. Title and message now have examples; audience choices use
compact checked rows. A multi-character class search retained focus and kept a
filtered-out selection visible and removable. The high and urgent priority
colors were also observed; the selected priority uses theme-tested semantic
colors. No update was saved or sent. Eighteen focused tests, including mounted
composer and audience-limit tests, and mobile type checking passed. An
immediate checkbox-to-search sequence interrupted typing in another browser
attempt; after refocusing and allowing the UI to settle, continuous typing
worked. In a later attempt, the browser reported focus on the document body
after clicking the search field and before typing. A subsequent check with the
in-app browser tab explicitly foregrounded successfully selected an audience
and typed “Synthetic” continuously while focus and the filtered-out selection
remained. Background-tab handling is a possible explanation for the earlier
interruption, but its cause was not established. No update was saved or sent;
native rendering and assistive technology were not checked.
[Earlier form](../artifacts/beta-polish-local/timetable-current/new-update-before.jpg) ·
[Earlier audiences](../artifacts/beta-polish-local/timetable-current/new-update-audience-before.jpg) ·
[Foreground search](../artifacts/beta-polish-local/timetable-current/update-filter-foreground.jpg) ·
[Normal priority](../artifacts/beta-polish-local/timetable-current/update-priority-normal.jpg) ·
[High priority](../artifacts/beta-polish-local/timetable-current/update-priority-high.jpg) ·
[Urgent priority](../artifacts/beta-polish-local/timetable-current/update-priority-urgent.jpg)

The Departure coordination screen was checked at 393 px in the local web
preview with a synthetic account. Journeys now shows one empty message;
Requests and Handovers show their notes only when a corresponding action is
available, retaining an entered note when the list changes. The transport route
form has visible selector labels and examples in its empty fields. No route,
request, or handover was created. Ten mounted empty-state tests, 14 focused
departure tests, and mobile type checking passed. Populated workflows, native
rendering and assistive technology were not checked in this preview.
Strict Simulation source conformance also passed at revision 562; rendered
Simulation was not tested.
[Journeys before](../artifacts/beta-polish-local/timetable-current/departure-journeys-empty-before.jpg) ·
[Journeys after](../artifacts/beta-polish-local/timetable-current/departure-journeys-empty-after.jpg) ·
[Requests before](../artifacts/beta-polish-local/timetable-current/departure-requests-empty-before.jpg) ·
[Requests after](../artifacts/beta-polish-local/timetable-current/departure-requests-empty-after.jpg) ·
[Handovers before](../artifacts/beta-polish-local/timetable-current/departure-handovers-empty-before.jpg) ·
[Handovers after](../artifacts/beta-polish-local/timetable-current/departure-handovers-empty-after.jpg) ·
[Route form before](../artifacts/beta-polish-local/timetable-current/departure-route-before.jpg) ·
[Route form after](../artifacts/beta-polish-local/timetable-current/departure-route-after.jpg)

The pickup forms were subsequently reviewed in the same 393 px local preview.
Their selectors now show visible labels, text fields have examples, and the
back label fits the phone header. Dated handovers remain mounted while a pickup
form is open so an existing guarded handover draft is not discarded. No
authority, plan or request was saved. Five focused pickup tests and mobile
type checking passed; populated pickup and handover flows, native rendering and
assistive technology were not checked. Strict Simulation source conformance
passed after these edits at revision 562; rendered Simulation was not tested.
[Verify before](../artifacts/beta-polish-local/timetable-current/departure-verify-before.jpg) ·
[Verify after](../artifacts/beta-polish-local/timetable-current/departure-verify-after.jpg) ·
[Plan before](../artifacts/beta-polish-local/timetable-current/departure-plan-before.jpg) ·
[Plan after](../artifacts/beta-polish-local/timetable-current/departure-plan-after.jpg) ·
[Assisted request before](../artifacts/beta-polish-local/timetable-current/departure-assisted-before.jpg) ·
[Assisted request after](../artifacts/beta-polish-local/timetable-current/departure-assisted-after.jpg)

The transport route draft is reset for a new route after the original command
is settled; optional fields and selection changes also participate in its
unsaved-change guard. Fifteen focused tests, including the mounted command and
draft lifecycle, and mobile type checking passed using simulated responses.
The live save lifecycle was not exercised.

The current synthetic owner and teacher sessions did not expose an Events
workspace. The owner’s unavailable state was checked in the local preview;
Events editing and populated states remain unverified in this pass.
[Events availability](../artifacts/beta-polish-local/timetable-current/events-owner-unavailable.jpg)

Governance Authority, Register, Profile and a Privacy policy draft were checked
at 393 px in the in-app browser using the synthetic owner. Form selectors now
have visible labels, blank fields have examples, the policy back label fits,
and the empty register explains the profile match with a working link to the
profile. No profile, authority or policy was saved. Sixty focused Governance,
navigation and command tests and mobile type checking passed. Native rendering,
assistive technology and a populated policy review remain unverified.
[Authority before](../artifacts/beta-polish-local/timetable-current/governance-authority-before.jpg) ·
[Authority after](../artifacts/beta-polish-local/timetable-current/governance-authority-after.jpg) ·
[Policy before](../artifacts/beta-polish-local/timetable-current/governance-policy-before.jpg) ·
[Policy after](../artifacts/beta-polish-local/timetable-current/governance-policy-after.jpg) ·
[Empty register](../artifacts/beta-polish-local/timetable-current/governance-register-after.jpg) ·
[Profile before](../artifacts/beta-polish-local/timetable-current/governance-profile-before.jpg) ·
[Profile after](../artifacts/beta-polish-local/timetable-current/governance-profile-after.jpg)

An additional 393 px policy editor check grouped the four audience switches
into one surface and aligned acknowledgement with its label. A synthetic
browser toggle was changed and restored without saving; two focused Governance
tests and mobile typechecking passed. Native rendering was not checked.
[Before](../artifacts/beta-polish-local/timetable-current/governance-policy-editor-independent-review-bottom.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/governance-policy-editor-grouped-after-bottom.jpg)
The profile's learner and service switches were similarly grouped and a
synthetic toggle was changed and restored without saving. Two focused tests and
mobile typechecking passed; native rendering was not checked.
[Profile](../artifacts/beta-polish-local/timetable-current/governance-profile-grouped-after-bottom.jpg)

The empty Governance History view was also inspected at 393 px in the same
owner session. It was legible without changes; populated history was not
available in this account. [History](../artifacts/beta-polish-local/timetable-current/governance-history-empty.jpg)

An isolated synthetic Events account was then checked at 393 px using the
previously approved local Playwright fallback. The authorized event response
does not contain a linked place name; the UI now says so rather than showing a
blank or an ID. Session ranges show the date once for same-day events and keep
nonzero seconds without milliseconds. The editable attendance register no
longer repeats its status, while locked, stale, read-only and unknown-status
states retain the separate label. No event or attendance was saved. Twenty-six
event presentation tests, 25 event register tests, and mobile type checking
passed. The exact linked place name still needs an authorized data source;
native and screen-reader rendering were not tested.
[Event before](../artifacts/beta-polish-local/timetable-current/events-populated-detail.jpg) ·
[Event after](../artifacts/beta-polish-local/timetable-current/events-populated-detail-final.jpg) ·
[Register before](../artifacts/beta-polish-local/timetable-current/events-populated-register.jpg) ·
[Register after](../artifacts/beta-polish-local/timetable-current/events-populated-register-after.jpg)

The unsaved Events editor and attendance rules were checked at 393 px in a
separate synthetic owner session using local Playwright. Selectors now display
their labels, blank fields offer examples, and Remove session appears only
when another session remains. A second session was added locally to check the
control; no event or rule was saved. New-event suggested times round forward
to whole minutes; saved and edited timestamps retain their precision. The web
datetime input still displays zero seconds and milliseconds because its existing
editing precision is unchanged. Attendance history pagination now clamps after
a shorter refresh, and session ranges spanning a daylight-saving offset change
show both offsets. Forty-eight focused editor/navigation tests, 29 focused
policy tests, 28 presentation/register tests and mobile type checking passed.
Native rendering, screen-reader use and saved event workflows were not checked.
[Editor before](../artifacts/beta-polish-local/timetable-current/events-new-top.jpg) ·
[Editor after](../artifacts/beta-polish-local/timetable-current/events-new-top-after.jpg) ·
[Single session](../artifacts/beta-polish-local/timetable-current/events-new-session-bottom-after.jpg) ·
[Two sessions](../artifacts/beta-polish-local/timetable-current/events-new-two-sessions-after.jpg) ·
[Rules after](../artifacts/beta-polish-local/timetable-current/events-settings-top-after.jpg)

The Events preparation, duty selection and draft review were also inspected
with unsaved synthetic input at 393 px. Invalid review feedback now appears next
to Review, and the review facts use one grouped surface with “No register” for
an attendance-free session. No event was saved. At maximum scroll after a
validation error, the Review button had 44 px of clearance above the floating
dock at both 393 px and 320 px; the earlier near-dock capture was not at the
scroll limit. Forty-eight focused editor/navigation tests and mobile typecheck
passed. Rendered native and assistive-technology checks remain unrun.
[Validation before](../artifacts/beta-polish-local/timetable-current/events-review-validation-unsaved.jpg) ·
[Validation after](../artifacts/beta-polish-local/timetable-current/events-review-validation-after.jpg) ·
[Review before](../artifacts/beta-polish-local/timetable-current/events-review-unsaved-top.jpg) ·
[Review after](../artifacts/beta-polish-local/timetable-current/events-review-top-after.jpg) ·
[393 px clearance](../artifacts/beta-polish-local/timetable-current/events-review-gap-393.jpg) ·
[320 px clearance](../artifacts/beta-polish-local/timetable-current/events-review-gap-320.jpg)

The synthetic recorder’s assigned Events list, detail, closed register and
empty history were inspected at 393 px in an isolated local browser. A reason
field previously appeared when no related action was available; it is now hidden
in that state while entered reasons remain in memory if permissions change.
The first before capture was overwritten by the later check, so only after
screenshots are retained. Twenty-six focused Event register tests and mobile
typecheck passed. No record was changed; open-window, paid-event, guardian and
native cases remain unverified.
[Closed register](../artifacts/beta-polish-local/timetable-current/events-deep-recorder-assigned-register-lower.jpg) ·
[History](../artifacts/beta-polish-local/timetable-current/events-deep-recorder-history.jpg)

Teaching feedback’s unsaved request form was checked at 393 px in the in-app
browser. Teacher, Class and Ask have visible labels; parameter selections show
a count and expose their checked state. In the browser accessibility tree,
Punctuality changed from checked to unchecked and back on selection, and the
count followed. Ten focused tests using React Native Web controls and mobile
typechecking passed. No request was published; native screen readers and a
populated class workflow were not checked.
[Before](../artifacts/beta-polish-local/timetable-current/teaching-feedback-form-before.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/teaching-feedback-form-after.jpg)

The Teaching feedback form bottom and a separate synthetic owner's populated
request list and unreleased results were visually inspected at 393 px. The
screens were readable and left unchanged; no request was submitted or closed.
The available member account had no access, so response-entry and released
results remain unverified in this pass. Native rendering was not checked.
[Form bottom](../artifacts/beta-polish-local/timetable-current/teaching-feedback-form-bottom.jpg) ·
[Populated list](../artifacts/beta-polish-local/timetable-current/teaching-feedback-owner-populated-top.jpg) ·
[Unreleased results](../artifacts/beta-polish-local/timetable-current/teaching-feedback-owner-results-top.jpg)

The published synthetic Reports release was inspected at 393 px in an
isolated local browser, including both learner disclosures and a course
detail. A missing roll number no longer introduces an empty dash before the
learner’s name; expanded admission details and scores remain visible. Forty-nine
focused Reports tests and mobile typechecking passed, including missing, zero
and positive roll values. No report was changed, reviewed, downloaded or
printed. Native, screen-reader and export behavior were not checked.
[Before](../artifacts/beta-polish-local/timetable-current/reports-populated-release-top-after.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/reports-populated-release-top-final.jpg) ·
[Expanded after](../artifacts/beta-polish-local/timetable-current/reports-populated-learner-open-final.jpg)

The active synthetic report scheme and course plan were inspected at 393 px.
The back label now fits and returns to the Schemes view; the correction reason
field has an example that does not populate the draft. Thirty-seven focused
tests and mobile typecheck passed. No corrected report was generated. The
browser check verified the Schemes context, not a separate status filter.
[Before](../artifacts/beta-polish-local/timetable-current/reports-deep-active-scheme-top.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/reports-scheme-settled-after.jpg) ·
[Return](../artifacts/beta-polish-local/timetable-current/reports-scheme-return-after.jpg)

The coordinator release view now consistently masks result values for a
withheld report or withheld subject, while retaining non-result metadata and
unchanged source records. Twenty-six focused mounted, contract and print tests
and mobile typecheck passed, including complete-result controls. The available
browser fixture contained only completed outcomes, so withheld rendering was
not verified in the browser. A separate learner-facing robustness concern
around secondary grades and cumulative-source details remains to be evaluated
against a valid withheld fixture.

Strict Simulation source conformance passed after these Reports changes at
revision 562 (`sha256:fea2ef61fdd6a3d48422f1934d71fd5d802f29e35daac17dd118f7d1f819b424`);
rendered Simulation was not tested.

Learner report summaries now suppress secondary grades and cumulative-source
details when the whole report is withheld, with matching subject-only handling.
Twenty-seven focused mounted, contract and print tests passed; ordinary results
and source records remain intact. The existing fixture has no withheld learner
report, so this is mounted synthetic verification, not a browser or native check.

The synthetic learner's assigned-work screen was inspected at 393 px in an
isolated browser. Its response field has an example and distinguishes an
untouched revision-zero placeholder, unsaved edits, saved drafts and recovery.
An initial candidate incorrectly treated the server's revision-zero object as
saved; the final browser check confirmed “No draft saved yet” and then “Unsaved
changes” after typing. Save remains available for an empty draft; no work was
saved or submitted. Twenty-eight focused tests and mobile typecheck passed.
Submitted, returned, native and screen-reader states remain unverified.
[Before](../artifacts/beta-polish-local/timetable-current/learner-work-assignment-detail-top-393.jpg) ·
[Untouched final](../artifacts/beta-polish-local/timetable-current/learner-work-copy-untouched-final.jpg) ·
[Edited final](../artifacts/beta-polish-local/timetable-current/learner-work-copy-edited-final.jpg)

The learner and guardian Diary & practice empty views were inspected in isolated
393 px previews, with a further 320 px learner check. Date summaries now use
civil-date formatting, and the Attention filter and count fit in two rows on
narrow screens. A shared web header displays “Back” below 350 px while retaining
the full accessible destination and existing handler. Diary, Schedule settings
and Reports return paths were checked; the 393 px label remains unchanged.
Forty-nine focused tests and mobile typechecking passed. No diary state was
changed; populated diary details and native header behavior remain unverified.
[Before](../artifacts/beta-polish-local/timetable-current/diary-learner-personal-top-393.jpg) ·
[393 px after](../artifacts/beta-polish-local/timetable-current/back-diary-393-after.jpg) ·
[320 px after](../artifacts/beta-polish-local/timetable-current/back-diary-320-after.jpg) ·
[Second route](../artifacts/beta-polish-local/timetable-current/back-settings-320-after.jpg)

The synthetic invigilator’s current assigned assessment and Exam day were
inspected at 393 px. Duplicate identical course/subject text is suppressed,
same-day time ranges are concise, and an unopened marking state no longer
looks like an empty recorded roster. Twenty-five focused tests and mobile
typechecking passed, including time-zone and daylight-saving boundaries. The
preview’s summary and detail agreed on UTC start time, but the instant was not
independently verified. No duty or exam action was taken; native and open-sitting
states remain unverified.
[Before](../artifacts/beta-polish-local/timetable-current/invigilator-assigned-top.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/invigilator-assigned-top-after.jpg) ·
[Results](../artifacts/beta-polish-local/timetable-current/invigilator-exam-day-scroll-2-after.jpg)

Connected apps and its access disclosure were inspected at 393 px in the
synthetic owner session and left unchanged. No connection, export or setting
was changed. [Connected apps](../artifacts/beta-polish-local/timetable-current/connections-top-current.jpg)

Strict Simulation source conformance passed at revision 562 after these edits
(`sha256:9ffc194213dce4763a7b822d38f4b9e36844ba4b853000f2a6ea8055ea12f02a`);
rendered Simulation was not tested.

The populated synthetic learner and guardian timetable week and a period detail
were inspected at 393 px. When, Room and Teacher now share one grouped surface;
time, room, teacher and status matched the visible week list, and Back retained
the same learner, date and week. Twenty-one focused schedule tests and mobile
typechecking passed. No schedule was changed. The fixture displayed UTC; its
institution timezone was not independently established. Native rendering was
not checked.
[Before](../artifacts/beta-polish-local/timetable-current/schedule-guardian-detail-deep-393.jpg) ·
[Guardian after](../artifacts/beta-polish-local/timetable-current/schedule-guardian-detail-after-393.jpg) ·
[Learner after](../artifacts/beta-polish-local/timetable-current/schedule-learner-detail-after-393.jpg)

Two synthetic owner Repairs workspaces were also inspected at 393 px, including
All repairs and All status across campuses. Both had no current repair records;
their empty controls were readable and left unchanged. A populated repair and
its lifecycle remain unverified in this pass. No repair or settings were changed.
[Empty Repairs](../artifacts/beta-polish-local/timetable-current/repair-scoped-owner-all.jpg)

Two populated synthetic guardian Departure views were inspected at 393 px:
a planned pickup with an approved change request, and a completed pickup with
a returned residential outing. Civil dates are now readable, and the outing
card labels destination, reason and campus response while retaining its
campus-zone pickup and return times. Sixteen focused Departure tests and ten
outing/assessment tests passed, as did mobile typecheck. No request or outing
was changed. Native rendering, pending outings and ready-for-pickup states were
not checked.
[Pickup before](../artifacts/beta-polish-local/timetable-current/guardian-departure-populated-current-top.jpg) ·
[Pickup after](../artifacts/beta-polish-local/timetable-current/guardian-departure-populated-final-top.jpg) ·
[Outing before](../artifacts/beta-polish-local/timetable-current/guardian-departure-top-review.jpg) ·
[Outing after](../artifacts/beta-polish-local/timetable-current/guardian-outing-populated-final-top.jpg)

The unsaved guardian pickup and outing forms were subsequently inspected at
393 px, with an outing check at 320 px. Reason and destination fields now have
examples, and the outing form identifies the campus timezone above its time
inputs. Inputs remained empty and no request was sent. A follow-up audit also
found that withdrawn outing notes were incorrectly attributed to the campus;
the display now labels those as withdrawal notes. Fifteen focused pickup tests,
nine outing/departure form tests, eleven outing attribution tests and mobile
typechecking passed. A withdrawn record was not available for browser review;
native rendering and actual request submission were not tested.
[Pickup example](../artifacts/beta-polish-local/timetable-current/guardian-pickup-form-393-middle-after.jpg) ·
[Outing timezone](../artifacts/beta-polish-local/timetable-current/guardian-outing-form-393-top-after.jpg) ·
[Outing at 320 px](../artifacts/beta-polish-local/timetable-current/guardian-outing-form-320-middle-after.jpg)

A populated synthetic Dining service and weekly menu were inspected at 393 px.
The Menu plan now uses a readable “Service” Back label, and browser navigation
returned to the same service and draft. Twenty-nine focused tests and mobile
typechecking passed. No menu or service was changed. Native rendering and
operating sessions were not checked.
[Before](../artifacts/beta-polish-local/timetable-current/dining-owner-weekly-menu-audit-top.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/dining-owner-weekly-menu-label-after.jpg) ·
[Return](../artifacts/beta-polish-local/timetable-current/dining-owner-service-return-after.jpg)

A populated synthetic visit and organiser disclosure were inspected at 393 px.
Sharing expiry now uses the visit's campus timezone and displays its offset;
when the zone is unavailable it no longer silently falls back to device time.
Thirty-one focused tests covered different zones, daylight-saving transitions,
invalid values and fractional precision; mobile typecheck passed. The browser
fixture confirmed the displayed UTC offset only. No visit or sharing action was
taken; native rendering and other live timezone combinations were not checked.
[Before](../artifacts/beta-polish-local/timetable-current/staff-visit-sharing-review.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/staff-visit-sharing-after.jpg)

Strict Simulation source conformance passed at revision 562 after these changes;
rendered Simulation was not tested.

The synthetic Organization “New node” form was reviewed at 393 px. Its type,
colour, parent and head selectors now have visible labels, and Description has
an example. Four focused Organization tests and mobile typechecking passed;
strict Simulation source conformance passed without a receipt refresh. No node
was saved, and populated organization and native rendering remain unverified.
[Before](../artifacts/beta-polish-local/timetable-current/organization-new-node-top-review.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/organization-new-node-form-after.jpg)

A populated Organization editor exposed duplicate parent names in different
branches. Parent choices now include their ancestor paths; identical paths have
an identity suffix, while descendant exclusion and submitted IDs are unchanged.
Five focused tests and mobile typechecking passed. In a 393 px synthetic browser
session, option labels were checked in the DOM and an unsaved selected path was
visually inspected; the browser did not capture the native select popup. No
organization was saved. [Selected path](../artifacts/beta-polish-local/timetable-current/organization-parent-paths-selected-final.jpg)

A synthetic staff self-assignment now displays “Active” consistently with the
administrator view. One focused mounted test and mobile typechecking passed;
the 393 px browser view was rechecked without changing staff data.
[After](../artifacts/beta-polish-local/timetable-current/staff-self-assignments-status-after-top.jpg)

A populated academic subject editor showed zero linked records despite an
existing course link. The editor now identifies the categories included in its
count and notes that other links can be omitted. Twenty-one focused tests and
mobile typechecking passed, and the subject editor was checked at 393 px without
saving. Course links are still outside this count; the count and review rules
were not changed. [After](../artifacts/beta-polish-local/timetable-current/academic-subject-count-scope-bottom-after.jpg)

The populated Class 7 A editor was checked at 393 px. Board and Reason for
change now show examples while remaining empty; the existing review flow is
unchanged. Twenty-one academic catalogue tests and mobile typechecking passed;
no class was saved. The separate bulk class form was also inspected and left
unchanged. Native rendering was not checked.
[Class editor](../artifacts/beta-polish-local/timetable-current/academic-class-editor-lower-after.jpg) ·
[Bulk class form](../artifacts/beta-polish-local/timetable-current/academic-class-bulk-bottom-review.jpg)
The duplicate and nonconflicting bulk matrix previews were also reviewed at
393 px; both were clear and left unchanged. Entries survived returning to edit;
no classes were created. [Duplicate](../artifacts/beta-polish-local/timetable-current/academic-class-matrix-review-top.jpg) ·
[Ready](../artifacts/beta-polish-local/timetable-current/academic-class-matrix-ready-review.jpg)
Campus term dates were inspected at 393 px in inherited and unsaved custom
states. The academic destination now uses the shorter Back label “Academics”
when applicable, without changing the destination. The visual check, a focused
mounted test and mobile typechecking passed. A subsequent isolated browser
check followed Back to the academic terms catalogue; no dates were saved.
[Custom dates](../artifacts/beta-polish-local/timetable-current/academic-campus-term-custom-bottom-review.jpg) ·
[Back destination](../artifacts/beta-polish-local/timetable-current/academic-term-back-route-after.jpg)
The populated term editor was also inspected at 393 px; its fields, state
selector and review action were readable, so it was left unchanged. No term was
saved. [Term editor](../artifacts/beta-polish-local/timetable-current/academic-term-edit-bottom-review.jpg)
Strict Simulation source conformance passed for these presentation changes;
rendered Simulation and native devices were not checked.

The guardian attendance leave form was inspected at 393 px using an isolated
synthetic account. The category now has a visible label and the reason field an
example. Validation now runs before the confirmation: a reversed date range
shows an error, while valid dates reach review. The original validator and
server checks remain in use; no leave request was submitted. Twenty-three
focused leave tests and mobile typechecking passed. Native rendering and actual
submission were not checked in this pass.
[Form](../artifacts/beta-polish-local/timetable-current/guardian-attendance-leave-after-top.png) ·
[Invalid range](../artifacts/beta-polish-local/timetable-current/guardian-attendance-leave-reversed-range-after.png) ·
[Valid review](../artifacts/beta-polish-local/timetable-current/guardian-attendance-leave-valid-review-after.png)

The synthetic guardian attendance summary was checked at 393 px. Its duplicated
“Not recorded” label was removed; the threshold and missing-record explanation
remain. Twenty focused attendance tests and mobile typechecking passed. No
attendance data changed; populated and native views were not checked.
[After](../artifacts/beta-polish-local/timetable-current/guardian-attendance-records-after-top.jpg)

The Calendar important-date form was checked at 393 px with a synthetic owner.
Its fields now show examples and the existing validation warning appears beside
Review. A valid unsaved draft reached review and was returned to editing; no
date was published. All 175 focused Calendar and navigation tests and mobile
typechecking passed. Native rendering was not checked.
[Validation](../artifacts/beta-polish-local/timetable-current/calendar-important-date-after-validation.png) ·
[Review](../artifacts/beta-polish-local/timetable-current/calendar-important-date-after-review.png)
An independent maximum-scroll check placed the review button 100 px above the
dock at 393 × 852, and the button was clickable.
[Maximum scroll](../artifacts/beta-polish-local/timetable-current/calendar-important-date-validation-independent.jpg)
Validation feedback now identifies the invalid title, category or description
instead of requesting a category when only the title is missing. Eight focused
tests and mobile typechecking passed; a title-only error was visually rechecked.

Campus event observation settings were inspected at 393 px for the campus
chooser, inherited default and unsaved custom hours. No material layout issue
was observed and no settings were saved; native rendering was not checked.
[Custom hours](../artifacts/beta-polish-local/timetable-current/campus-observation-rule-custom-review-top.jpg)

The empty Student care concern form was inspected at 393 px with a synthetic
owner. Guidance, selectors and the disabled Record action were legible and
clear of the dock, so no visual change was made. No concern was recorded; a
populated form and native rendering were not checked.
[Top](../artifacts/beta-polish-local/timetable-current/student-care-intake-independent-review-top.jpg) ·
[Bottom](../artifacts/beta-polish-local/timetable-current/student-care-intake-independent-review-bottom.jpg)
The Care owner-recovery disclosure was also inspected at 393 px and left
unchanged. Three available synthetic owners had no assigned cases, so this does
not establish populated case-detail coverage; no protected record was created.
[Owner recovery](../artifacts/beta-polish-local/timetable-current/student-care-owner-recovery-independent-review-bottom.jpg)

The unsaved In & Out visitor-entry form was checked at 393 px. Its fields,
guidance and disabled action were readable and left unchanged. No entry or
photo was recorded; native rendering was not checked.
[Visitor entry](../artifacts/beta-polish-local/timetable-current/gate-visitor-entry-independent-review-bottom.jpg)

The Campus Setup source-approval form was checked at 393 px. The source name now
shows an example appropriate to the selected type, and the identifier prompt
asks for the actual device or provider ID. Existing scope and activation checks
remain unchanged. Twelve focused topology tests and mobile typechecking passed;
no source was activated. Native rendering was not checked.
[After](../artifacts/beta-polish-local/timetable-current/campus-source-editor-hints-after-top.jpg)
The populated campus editor was also checked at 393 px. Name, code, timezone
and optional address fields show examples without populating them. Twelve
focused topology tests and mobile typechecking passed; no campus was saved.
[Address](../artifacts/beta-polish-local/timetable-current/campus-edit-address-hints-after-bottom.jpg)
The populated place editor's primary action now says “Save place,” accurately
describing its scope. Twelve focused topology tests and mobile typechecking
passed; no place was saved. Historical local browser scripts that target this
action still use its old label and need updating if rerun.
[Place editor](../artifacts/beta-polish-local/timetable-current/campus-place-save-label-after-bottom.jpg)
The class-location editor was checked at 393 px; its heading and save action
now identify the location being changed. Twelve focused topology tests and mobile
typechecking passed; no placement was saved. Older local fixture scripts that
select the former class save label require updates if rerun.
[Class location](../artifacts/beta-polish-local/timetable-current/campus-class-location-label-after-top.jpg)
The Add campus location form was inspected at 393 px. Place name and capacity
now have examples; the empty values, generated-code guidance and creation
validation are unchanged. Fifteen focused tests and mobile typechecking passed;
no place was created. [Form](../artifacts/beta-polish-local/timetable-current/campus-add-place-hints-after-bottom.jpg)
The empty visitor queue was also inspected, and Back returned to the movement
controls in an isolated 393 px browser session. No record was changed; a
populated queue and native rendering remain unverified.
[Movement return](../artifacts/beta-polish-local/timetable-current/gate-visitor-queue-back-review-top.jpg)

The borrowing question editor was checked at 393 px with a synthetic borrower.
It now shows the recipient before review, and Back and Cancel protect unsaved
text. Review returns to the draft without losing it. The earlier-return date
guard was covered by a mounted test; that option was unavailable on the returned
browser fixture. All 219 focused Resources/navigation tests and mobile
typechecking passed. No question was sent; native rendering was not checked.
[Editor](../artifacts/beta-polish-local/timetable-current/resource-record-question-editor-after-393.png) ·
[Review](../artifacts/beta-polish-local/timetable-current/resource-record-question-review-after-393.png) ·
[Browser evidence](../artifacts/beta-polish-local/timetable-current/resource-record-question-browser-393.json)

An active synthetic loan's earlier-return form was checked at 393 px. The
return time now starts empty and requires an explicit choice; the scoped clock
remains the picker seed and the existing bounds and review are retained. The
browser check covered an untouched time, guarded timestamp changes, future-time
rejection and fractional-second preservation. Forty-two focused Resources and
temporal tests and mobile typechecking passed; no report was sent. Native
hardware and rendered Simulation were not checked.
[Before](../artifacts/beta-polish-local/timetable-current/resource-earlier-return-editor-before-393.png) ·
[After](../artifacts/beta-polish-local/timetable-current/resource-earlier-return-editor-after-393.png) ·
[Browser evidence](../artifacts/beta-polish-local/timetable-current/resource-earlier-return-browser-393.json)

Optional equipment dates were checked at 393 px. Clearing a date directly in
the browser now leaves it blank and resets the review attestation; the existing
Clear control still works. Required and malformed date cases remain rejected
in mounted checks. Twenty-nine focused tests and mobile typechecking passed;
no catalogue record was saved and native rendering was not checked.
[Before](../artifacts/beta-polish-local/timetable-current/resource-equipment-clear-before-393.png) ·
[After](../artifacts/beta-polish-local/timetable-current/resource-equipment-clear-after-393.png) ·
[Browser evidence](../artifacts/beta-polish-local/timetable-current/resource-equipment-clear-browser-393.json)

An available pooled resource and an individually tracked item were checked at
393 px. The list and detail now distinguish catalogue status from the
individual-copy borrowing restriction; pooled stock has no Issue action, while
an eligible individual copy retains it. Twenty focused Resources tests and
mobile typechecking passed. No record was changed; native rendering was not
checked. [List](../artifacts/beta-polish-local/timetable-current/resource-pooled-list-after-393.png) ·
[Detail](../artifacts/beta-polish-local/timetable-current/resource-pooled-detail-after-393.png) ·
[Browser evidence](../artifacts/beta-polish-local/timetable-current/resource-pooled-browser-393.json)

The resource Issue form's accessory rows were checked at 393 px. Each row now
has distinct labels and invalid rows explain what needs correction before Issue
is enabled. The browser check covered a blank second accessory, zero quantity,
valid rows and removal; no item was issued. Twenty-one focused Resources tests
and mobile typechecking passed; native rendering was not checked.
[Invalid accessory](../artifacts/beta-polish-local/timetable-current/resource-issue-accessories-after-393.png) ·
[Browser evidence](../artifacts/beta-polish-local/timetable-current/resource-issue-accessories-browser-393.json)
Strict Simulation source conformance passed for the location hints, learner
report display and accessory preflight at revision 562
(`sha256:3e11842ee287dab816aa7e58665e1ec60bfd9ff9c87c76a3f1beda0f0dcfa691`);
rendered Simulation was not tested.
Strict Simulation source conformance passed for the campus examples,
assessment-history timestamp and pooled-stock display at revision 562
(`sha256:6b57461f1a3faf56d57b640f2cec6fd43a10903f63c4be5eed09f18a3faf94b1`);
rendered Simulation was not tested.
Strict Simulation source conformance passed for the Campus source prompts,
assessment display and equipment date change at revision 562
(`sha256:0e0836ba7331fba2bec08c0f35d92c7e8b3d9382e8eca0854f0d6cb42ea55a46`);
rendered Simulation was not tested.
Strict Simulation source conformance passed for the earlier-return and
assessment Back-label changes at revision 562
(`sha256:fa95e9bc5e54978a849db96781c332298e5a6f2c86dca6d9b8274e2b52714e98`);
rendered Simulation was not tested.
Strict Simulation source conformance passed for this editor and the assessment
row spacing at revision 562
(`sha256:02bce3c68813945fbc00c0dafa4af1278ddf23b6d7ed99fef06a4bd0a6017f42`);
rendered Simulation was not tested.

Repair setup was reviewed at 393 px. A labelled verifier picker replaces
visually ambiguous choices, refresh is a secondary action, and the existing
urgent-alert constraints are explained beside their fields. An isolated browser
check confirmed refresh preserved unsaved choices, named-verifier selection
requires a person, and equal alert times were rejected before dispatch. Twenty-
five focused tests and mobile typechecking passed; no settings were saved and
native picker execution was not checked.
[Before](../artifacts/beta-polish-local/timetable-current/repair-settings-top-before-393.png) ·
[After](../artifacts/beta-polish-local/timetable-current/repair-settings-top-after-393.png) ·
[Browser evidence](../artifacts/beta-polish-local/timetable-current/repair-settings-browser-393.json)

A populated repair detail was checked at 393 px. Its Back label now fits and
returns to the exact filtered list; history actions use readable labels while
retaining actor, time and status. Twenty-six focused tests and mobile
typechecking passed. No repair was changed; native and rendered Simulation
were not checked. [Detail](../artifacts/beta-polish-local/timetable-current/repair-detail-top-after-393.png) ·
[History](../artifacts/beta-polish-local/timetable-current/repair-detail-history-after-393.png) ·
[Browser evidence](../artifacts/beta-polish-local/timetable-current/repair-detail-browser-393.json)

The repair responsibility picker was inspected at 393 px. People are grouped
in a searchable list, the reason has an example, and the picker Back label
identifies the assignment. The isolated browser check confirmed that search
remained scoped to the repair, Back kept an entered reason, and both a person
and reason were required. Twenty-seven focused tests and mobile typechecking
passed; no assignment was saved and native rendering was not checked.
[Before](../artifacts/beta-polish-local/timetable-current/repair-responsibility-picker-before-393.png) ·
[After](../artifacts/beta-polish-local/timetable-current/repair-responsibility-picker-after-393.png) ·
[Browser evidence](../artifacts/beta-polish-local/timetable-current/repair-responsibility-browser-393.json)

Repair acceptance was inspected at 393 px. Cancel now uses the same dirty-note
guard as Back, and the optional note has an example. The isolated browser check
confirmed that Keep editing retains the note and Discard closes the form; no
acceptance was sent. All 242 focused Facilities/navigation tests and mobile
typechecking passed. Native and in-progress repair states were not checked.
[Guard](../artifacts/beta-polish-local/timetable-current/repair-acceptance-cancel-after-393.png) ·
[Browser evidence](../artifacts/beta-polish-local/timetable-current/repair-acceptance-browser-393.json)

Technician access was checked at 393 px. Expiry now appears empty until selected,
with the scoped clock used as the native picker seed; the form explains the
repair-only scope. The local browser check confirmed a person and future expiry
are required and fractional seconds are retained. Forty-six focused tests,
including mounted iOS/Android picker and retained-command cases, and mobile
typechecking passed. No access was granted; physical-device and rendered
Simulation behavior remain untested.
[Form](../artifacts/beta-polish-local/timetable-current/repair-technician-grant-actions-after-393.png) ·
[Picker](../artifacts/beta-polish-local/timetable-current/repair-technician-picker-after-393.png) ·
[Browser evidence](../artifacts/beta-polish-local/timetable-current/repair-technician-browser-393.json)
Strict Simulation source conformance passed for the Governance and technician
form changes at revision 562 (`sha256:2f6dbb6711dfbbafe53153c3b0dc04eaf126c9cfe0262d3191c1129ff55458b5`);
rendered Simulation was not tested.

The populated weekly timetable was reviewed at 393 px. When the matrix exceeds
its viewport, a hint now explains that more days are available sideways; the
matrix remains horizontally scrollable and its editing handlers are unchanged.
The Back label fits and its return to timetable planning was exercised. Twelve
focused timetable tests and mobile typechecking passed. No draft was changed or
saved; native rendering was not checked.
[Grid](../artifacts/beta-polish-local/timetable-current/academic-weekly-existing-mid-after.jpg) ·
[Scrolled](../artifacts/beta-polish-local/timetable-current/academic-weekly-scrolled-after.jpg)
The populated published weekly arrangement was also inspected at 393 px; its
periods, room details and sideways-scroll hint were clear, so it was left
unchanged. No timetable was changed. [Published arrangement](../artifacts/beta-polish-local/timetable-current/academic-weekly-published-bottom-review.jpg)
One existing draft period editor was also inspected at 393 px. Its fields,
selected room path and actions were readable and left unchanged. No period was
saved; other period types and native rendering remain unverified.
[Editor](../artifacts/beta-polish-local/timetable-current/academic-period-editor-middle-review.jpg)

An invigilator's unsent decline form was inspected at 393 px. Its reason field
now has an example; the field remains empty and the Send action disabled until
valid input. Eighteen focused assessment tests and mobile typechecking passed;
no response was sent. The available assessment was still in planning, so
populated marking and incident views remain unverified.
[Decline form](../artifacts/beta-polish-local/timetable-current/invigilator-decline-unsaved-after.jpg)
The unsaved assessment-cycle form was also reviewed at 393 px. The admin
landing title is now “Assessments,” allowing its Back label to fit without
changing navigation or guards. The Back action returned to the assessment list;
three focused navigation tests and mobile typechecking passed. No cycle was
created. [Cycle form](../artifacts/beta-polish-local/timetable-current/assessment-cycle-short-back-after.jpg)

A published course assessment and its read-only evidence view were inspected
at 393 px. The frozen roster date now uses the existing civil-date formatter,
and the evidence Back label fits when returning to the exact assessment. The
actual Back action returned to the same assessment and status query. Focused
date and navigation tests and mobile typechecking passed; no evidence or record
was changed. [Assessment](../artifacts/beta-polish-local/timetable-current/assessment-published-course-detail-after.jpg) ·
[Evidence](../artifacts/beta-polish-local/timetable-current/assessment-published-evidence-back-after.jpg)
A learner's published result was also checked at 393 px. Its record timestamp
now explicitly uses UTC with an offset and recorded precision because that wire
response provides no campus timezone. The shorter Results landing title fits in
Back, and actual Back returned to the same learner-results route. Eight focused
tests and mobile typechecking passed; no acknowledgement or record was changed.
[Record details](../artifacts/beta-polish-local/timetable-current/assessment-learner-record-details-after.jpg)
The learner Results search and nonmatching state were also checked at 393 px
and left unchanged. No result was acknowledged or altered.
[Empty search](../artifacts/beta-polish-local/timetable-current/assessment-learner-search-empty-review.jpg)
The populated course report's record details were also inspected. When the
response explicitly has no class ID, the report title is no longer labelled as
a class; class-based and legacy responses retain their existing class display.
Seventeen focused tests and mobile typechecking passed; no report or
acknowledgement changed. [Course report](../artifacts/beta-polish-local/timetable-current/assessment-learner-report-record-visible-after.jpg)
Publication history now displays its recorded instant with the assessment's
timezone, offset and fractional precision. Eight focused date/navigation tests
and mobile typechecking passed. No publication was changed; native rendering was
not checked. [History](../artifacts/beta-polish-local/timetable-current/assessment-publication-history-after.jpg)
An authorized synthetic scheduled exam and its unsaved amendment form were
reviewed at 393 px. Learner counts now use correct singular/plural, intervals
use the existing timezone-safe formatter, and the reason has an example.
Twenty-nine focused assessment, report and date-format tests and mobile
typechecking passed. No amendment was previewed or sent; native rendering was
not checked. [Before](../artifacts/beta-polish-local/timetable-current/assessment-amendment-top-review.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/assessment-amendment-top-after.jpg)
The same form's invigilator choices were reviewed at 393 px and spaced to a
minimum 44 px row height. Four focused mounted tests and mobile typechecking
passed; no invigilator selection or amendment was saved.
[Before](../artifacts/beta-polish-local/timetable-current/assessment-amend-invigilators-review.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/assessment-amend-invigilators-review-spacing-after.jpg)
Strict Simulation source conformance passed for the repair-action guard and
assessment presentation changes at revision 562
(`sha256:5e878690c60172382e51595c4da07381afd92294ddbe5242206f08121caf91ca`);
rendered Simulation was not tested.
The available synthetic assignment handover list had no published assignment;
it does not establish a populated reviewer or handover experience.
[Empty handover](../artifacts/beta-polish-local/timetable-current/assignment-handover-list-review.jpg)
Strict Simulation source conformance passed for the Governance profile, repair
picker and assessment copy changes at revision 562
(`sha256:bd5d9645aa4a645d8a74aeb4f9a84e3eb0580f375aa3213c79caaa591b621981`);
rendered Simulation was not tested.

The populated Care team view was inspected at 393 px. Civil assignment dates
now use the existing readable date formatter; source dates and actions are
unchanged. Thirty-six focused Care/date tests and mobile typechecking passed.
The Revoke action cleared the dock at maximum scroll; it was not invoked and no
care assignment was changed. Native rendering was not checked.
[After](../artifacts/beta-polish-local/timetable-current/student-care-team-dates-after-bottom.jpg)
Strict Simulation source conformance passed for the timetable, Care and repair
detail changes at revision 562 (`sha256:bcbf731d4c1cf3fa88f0e450c4d742f82cddc788accb30189974058744889bbd`);
rendered Simulation was not tested.

The existing Updates priority selector was checked in source and focused tests:
only the selected Normal, High or Urgent option uses the respective green,
amber or red theme treatment. Sixteen focused tests passed. The synthetic
accounts available for this check could not open the composer, so its rendered
states and native appearance were not verified.

An occupied synthetic Accommodation stay and arrangement were reviewed at
393 px and 320 px. Shared Facts labels and values now have clear separation,
and the arrangement explanation uses plain language. Stay timestamps identify
the device timezone; the list specifies that the cue applies to stay times,
since outing times use a separate campus zone. The same source instants were
checked in UTC and America/Los_Angeles browser contexts, including a 320 px
layout. Twenty-one focused tests and mobile typechecking passed. No stay was
changed; native rendering was not checked.
[Before](../artifacts/beta-polish-local/timetable-current/accommodation-populated-stay-audit-top.jpg) ·
[320 px](../artifacts/beta-polish-local/timetable-current/stay-zone-la-320-detail-after.jpg) ·
[UTC](../artifacts/beta-polish-local/timetable-current/stay-zone-utc-393-detail-after.jpg) ·
[List](../artifacts/beta-polish-local/timetable-current/stay-zone-la-393-list-final.jpg)

An existing synthetic returned loan and its history were inspected at 393 px.
Issue timestamps now say “Issued,” return observations say “Received,” and the
separate recorded time remains visible. Ten focused tests and mobile typecheck
passed. No loan action was taken; active and overdue states and native rendering
remain unverified.
[Before](../artifacts/beta-polish-local/timetable-current/borrower-loan-history-review.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/borrower-loan-history-after.jpg)

The populated synthetic Accommodation room list and detail were inspected at
393 px and 320 px. Both now use consistent allocation labels, and an empty
shared room explains that no beds have been individually named. Eleven focused
tests and mobile typecheck passed; no room or allocation changed. The fixture
had no populated named beds or furnishings, and native rendering was not
checked. [Before](../artifacts/beta-polish-local/timetable-current/accommodation-room-list-populated-audit.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/accommodation-room-list-populated-audit-after-393.jpg) ·
[320 px detail](../artifacts/beta-polish-local/timetable-current/accommodation-room-detail-populated-audit-lower-after-320.jpg)

An existing synthetic overdue loan and a returned loan were checked at 393 px.
Only the service-reported overdue status uses warning ink; the status text
remains visible. Eleven focused tests, theme contrast checks and mobile
typecheck passed. No loan action was taken; active non-overdue, partial-return
and native states remain unverified. [Overdue](../artifacts/beta-polish-local/timetable-current/loan-owner-status-after.jpg) ·
[Returned](../artifacts/beta-polish-local/timetable-current/loan-borrower-status-after.jpg)

The synthetic overdue-loan return, due-date and responsibility forms were
inspected at 393 px without submitting changes. The two reason fields now show
examples while remaining empty, and the empty custodian notice describes the
actual access prerequisites in plain language. Twenty-two focused tests and
mobile typecheck passed, including exact fractional due-time preservation in a
mocked command. The browser fixture contained no eligible next custodian;
populated selection and native rendering remain unverified.
[Due before](../artifacts/beta-polish-local/timetable-current/loan-due-unsaved-audit-top.jpg) ·
[Due after](../artifacts/beta-polish-local/timetable-current/loan-due-unsaved-after-lower.jpg) ·
[Responsibility before](../artifacts/beta-polish-local/timetable-current/loan-custody-unsaved-audit-lower.jpg) ·
[Responsibility after](../artifacts/beta-polish-local/timetable-current/loan-custody-unsaved-after-lower.jpg)

An existing synthetic Resource item and unsaved return-correction form were
inspected at 393 px. The compact Back label returns to the exact filtered Items
list; the correction reason has an example without populating the field or
enabling Save. Two hundred twelve focused Resources/navigation tests and
mobile typecheck passed, including a mocked fractional-timestamp payload. No
correction was submitted; an existing return receipt and native rendering were
not available in this pass.
[Item before](../artifacts/beta-polish-local/timetable-current/resource-owner-item-detail-audit-top.jpg) ·
[Item after](../artifacts/beta-polish-local/timetable-current/resource-owner-item-detail-after.jpg) ·
[Correction after](../artifacts/beta-polish-local/timetable-current/loan-correction-unsaved-after-lower.jpg)

The populated resource catalogue item and type editors were checked at 393 px.
Category labels are human-readable while retaining their enum values; guidance
changes with individual versus pooled tracking, and Notes has an example. Eight
focused tests and mobile typecheck passed. Tracking was switched locally and
restored without saving; native and other catalogue states remain unverified.
[Before](../artifacts/beta-polish-local/timetable-current/resource-catalogue-type-editor-top.jpg) ·
[Individual](../artifacts/beta-polish-local/timetable-current/resource-catalogue-type-editor-top-after.jpg) ·
[Pooled](../artifacts/beta-polish-local/timetable-current/resource-catalogue-type-pooled-after.jpg)

Strict Simulation source conformance passed after these Resources changes at
revision 562 (`sha256:f78dd72d5fcf1e4dfd668fd2d931a8d8f6ebee2f7035dcec9b7b0511e33c534e`);
rendered Simulation was not tested.

The populated synthetic Programme catalogue and editor were inspected at
393 px. The catalogue Back label now fits and returns to Courses; the editor
still returns to Programmes. Two hundred one focused Programme/navigation
tests and mobile typecheck passed. No programme was changed; native rendering
and submission were not checked.
[Before](../artifacts/beta-polish-local/timetable-current/programme-catalogue-readonly-top.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/programme-editor-return-after.jpg)

The synthetic learner's enrollment and profile tabs were inspected at 393 px.
Enrollment and group membership civil dates now render readably. Connections
and Groups work while viewing enrollment, lock when Change enrollment is open,
and unlock on cancellation. Twenty-four focused People tests and mobile
typecheck passed, including dirty/pending guards and date boundaries. No record
was changed; native rendering and a saved enrollment change remain unverified.
[Before](../artifacts/beta-polish-local/timetable-current/people-learner-detail-audit-top.jpg) ·
[Overview after](../artifacts/beta-polish-local/timetable-current/people-learner-overview-after.jpg) ·
[Groups after](../artifacts/beta-polish-local/timetable-current/people-learner-groups-final.jpg) ·
[Editor lock](../artifacts/beta-polish-local/timetable-current/people-enrollment-editor-after.jpg)

The populated synthetic Course overview and Course details were checked at
393 px and 320 px. Existing actions are grouped into one icon-led list, and a
long selected programme name and code wrap without changing the selected ID.
The detail Back action returned to the exact offering. Nine focused overview
tests, 24 course-selector tests and mobile typechecking passed, including
duplicate names and unavailable selections. No course was saved. Headless
browser screenshots did not capture the native option popup; native rendering
and screen-reader behavior remain unverified.
[Overview before](../artifacts/beta-polish-local/timetable-current/course-offering-populated-top-review.jpg) ·
[Overview after](../artifacts/beta-polish-local/timetable-current/course-offering-populated-top-review-grouped-393.jpg) ·
[Programme at 320 px](../artifacts/beta-polish-local/timetable-current/course-programme-selected-after-320.jpg)

The synthetic course's Manage group, elective-change and Plan sessions screens
were inspected at 393 px and 320 px. Enrollment dates render as civil dates;
elective choices have visible labels and empty fields have examples. The
activity planner shows its current draft timezone beside the time controls.
Twenty-three focused course tests, 39 timetable tests and mobile typecheck
passed. No elective or activity was reviewed or saved. Manage lab groups still
opens the shared People Groups directory; a populated lab-group workflow and
native rendering remain unverified.
[Group before](../artifacts/beta-polish-local/timetable-current/course-manage-group-top-review.jpg) ·
[Group after](../artifacts/beta-polish-local/timetable-current/course-manage-group-middle-review-after-393.jpg) ·
[Elective after](../artifacts/beta-polish-local/timetable-current/course-elective-change-top-review-after-393.jpg) ·
[Planner at 320 px](../artifacts/beta-polish-local/timetable-current/course-session-zone-after-320-middle.jpg)

Strict Simulation source conformance passed after these changes at revision 562
(`sha256:cf6558b85c540e5a8c4c49c1198dbc7999585b180ea665292e712bb410a15c71`);
rendered Simulation was not tested.

The synthetic learner's Connections and Groups child views were also checked.
Back from the linked guardian now restores the learner and Connections tab;
a fresh direct guardian link falls back to People. Two hundred five focused
People/navigation tests and mobile typechecking passed. No profile was changed.
The group still shows a legacy `Class 7A` label while the enrollment view says
`Class 7 A`; the backend label fix is not running in this preview.
[Connection return](../artifacts/beta-polish-local/timetable-current/people-connection-return-after.jpg) ·
[Direct-link return](../artifacts/beta-polish-local/timetable-current/people-connection-deep-return-after.jpg)

The populated synthetic Staff profile and People Work profile were checked at
393 px. Staff copy and status are clearer, and a zero-balance message appears
only after a successful empty read. The People view formats its joined date,
shows an empty-check state only when confirmed, and allows profile tabs while
the work record is read-only; mounted tests cover locking during edits and
pending writes. Twenty-six focused Staff tests, seven People tests and mobile
typechecking passed. The browser fixture had no editable checks or populated
leave balances; native rendering and saving changes were not checked.
[Staff before](../artifacts/beta-polish-local/timetable-current/staff-profile-populated-audit-middle.jpg) ·
[Staff after](../artifacts/beta-polish-local/timetable-current/staff-profile-populated-audit-middle-after.jpg) ·
[People before](../artifacts/beta-polish-local/timetable-current/staff-work-profile-top-review.jpg) ·
[People after](../artifacts/beta-polish-local/timetable-current/people-staff-work-profile-copy-final.jpg) ·
[Checks](../artifacts/beta-polish-local/timetable-current/people-staff-checks-copy-final.jpg)

The populated staff assignment and employment checks were inspected at 393 px.
Assignment dates now match the readable list format, Role is visibly labelled,
and saved completed checks start collapsed while pending checks remain open.
The shared disclosure exposes its expanded state on web. Enter and Space were
checked in a real browser; a temporary synthetic note survived collapse and
reopening, then was cleared. Thirty-two focused Staff tests, three disclosure
tests and mobile typecheck passed. No checks or assignments were saved; native
screen-reader and keyboard behavior remain unverified.
[Assignment before](../artifacts/beta-polish-local/timetable-current/staff-assignment-populated-audit-lower.jpg) ·
[Assignment after](../artifacts/beta-polish-local/timetable-current/staff-assignment-populated-audit-lower-after.jpg) ·
[Checks before](../artifacts/beta-polish-local/timetable-current/staff-existing-checks-candidate-9-lower.jpg) ·
[Checks after](../artifacts/beta-polish-local/timetable-current/staff-checks-initial-after.jpg) ·
[Keyboard check](../artifacts/beta-polish-local/timetable-current/staff-checks-keyboard-expanded-final.jpg)

The populated staff role list and the unsaved leave-policy form were inspected
at 393 px and 320 px. Assign role now opens immediately below its trigger,
before existing assignments, while preserving the form draft and guards.
Leave-policy fields have examples, and Review uses the existing validation
gate. Focused mounted tests and mobile typechecking passed, including zero
allowance, invalid thresholds, draft retention and unchanged command payloads.
No role or policy was saved; native rendering and populated leave policies
remain unverified.
[Role before](../artifacts/beta-polish-local/timetable-current/staff-role-assign-top-review.jpg) ·
[Role after](../artifacts/beta-polish-local/timetable-current/staff-assign-form-after-393.jpg) ·
[Policy before](../artifacts/beta-polish-local/timetable-current/staff-leave-policy-editor-audit-top.jpg) ·
[Policy after](../artifacts/beta-polish-local/timetable-current/staff-leave-policy-editor-after-393-top.jpg)

Strict Simulation source conformance passed after these Staff changes at
revision 562 (`sha256:0a3515a51b3481f80f51742368f3aeb4e655d30d9d79f48a562cb313a7e62505`);
rendered Simulation was not tested.

Strict Simulation source conformance passed after these changes at revision 562
(`sha256:b04c82e6218e02dd73d3b69e3666018627697325b89a344410551e0838b74f2b`);
rendered Simulation was not tested.

Strict Simulation source conformance passed after these changes at revision 562
(`sha256:d3d9bcbebc3758240de9d60102023287eed2cefbf160608f2f72fb7c32ff67c2`);
rendered Simulation was not tested.

Strict Simulation source conformance passed after these changes at revision 562
(`sha256:b734be7f217695d6bb3d33a187b77dc1176d32455fefaa1a1a31849104ac2664`);
rendered Simulation was not tested.

Strict Simulation source conformance passed after these changes at revision 562;
rendered Simulation was not tested.

Loan-history correction timestamps now use the neutral “Observed” label so a
correction that withdraws a mistaken return does not imply physical receipt.
Twelve focused history/status tests and mobile typecheck passed; a correction
receipt was not available for browser verification and no loan was changed.
Strict Simulation source conformance passed at revision 562
(`sha256:5b02723ba161aed471653df98e8a5782a7c5a813f96ac8db3bc07caea78cea0e`);
rendered Simulation was not tested.

Strict Simulation source conformance passed after these changes at revision 562
(`sha256:f94d20478294caed31f36ca308c6994ea3b01a7169366d3e11e9e6d81db04cd3`);
rendered Simulation was not tested.

Strict Simulation source conformance passed after these changes at revision 562
(`sha256:4f9b1d0f692d37c314569c483c36a4a3778d9a5c7bae24717be0792e4f14d51a`);
rendered Simulation was not tested.

Strict Simulation source conformance passed after the Departure changes at
revision 562 (`sha256:8bf301a5ebcaf39267aa88640bab8928b00c69510e6216fb230317d3a9bb0f86`);
rendered Simulation was not tested.

Strict Simulation source conformance passed after the schedule presentation at
revision 562 (`sha256:8bf301a5ebcaf39267aa88640bab8928b00c69510e6216fb230317d3a9bb0f86`);
rendered Simulation was not tested.

Strict Simulation source conformance passed after these changes at revision 562
(`sha256:33534dd88edae50f297756e6325ebc3708bbbafb67e3ae8fa822daff48302a15`);
rendered Simulation was not tested.

Strict Simulation source conformance passed after the Reports change at
revision 562 (`sha256:9560c1d23ff28e6fd9a2ce899cb742727e10e714775db63a7b374f68dbe9d86f`);
rendered Simulation was not tested.

Strict Simulation source conformance passed after both changes at revision 562;
rendered Simulation was not tested.

Strict Simulation source conformance passed at revision 562 after this pass;
rendered Simulation was not tested.

Strict Simulation source conformance passed after these changes at revision 562
(`sha256:9dea6ebceba8ed8a5ddd7df8fffc17200012d33ebb444d43c5e45d617094ae7e`).
Rendered Simulation was not tested.

The repair report's place and item pickers were reviewed in the local
phone-width preview. Their search fields now include relevant examples and an
integrated submit control, and place results use a compact grouped list.
Selecting a synthetic place returned it to the report; the item picker was
checked with an empty result set. No repair report was sent. The mounted
picker regression and 24 other focused Facilities tests passed, as did mobile
type checking. Populated item results and native rendering were not visually
checked in this pass.
[Place picker before](../artifacts/beta-polish-local/timetable-current/repair-place-picker-before.jpg) ·
[Place picker after](../artifacts/beta-polish-local/timetable-current/repair-place-picker-after.jpg) ·
[Item picker](../artifacts/beta-polish-local/timetable-current/repair-item-picker-after.jpg)

During this live-development pass, two other open synthetic attendance tabs
were later observed at zero marked after previously containing unsaved marks.
The development refresh occurred during the picker change; the exact refresh
mechanism was not established. No register was submitted. Keep unsaved work
out of the live preview while source edits are being made; this observation
does not establish production draft persistence.

The synthetic teacher's empty class-updates view and two-person roster gallery
were also inspected at phone width and left unchanged. Populated updates and
native rendering were not checked.
[Class updates](../artifacts/beta-polish-local/timetable-current/class-updates-empty.jpg) ·
[Roster gallery](../artifacts/beta-polish-local/timetable-current/class-gallery.jpg)

An isolated synthetic owner was signed in on a separate IPv6 loopback origin
and the Resources loan list, item list, item detail, issue and return views were
inspected at 393px. Shorter search hints fit the available space; the issue
form now explains when its current page has no available individual items, and
the return note has an example. Twelve focused resource policy/operations tests
and mobile type checking passed. No issue or return was submitted. The return
time editor still displays seconds and milliseconds on web; these are part of
the exact observation input and were not rounded. Native and populated issue
choices remain unverified in this pass.
[Loans before](../artifacts/beta-polish-local/timetable-current/resources-owner-list-before.jpg) ·
[Loans after](../artifacts/beta-polish-local/timetable-current/resources-owner-list-after.jpg) ·
[Items](../artifacts/beta-polish-local/timetable-current/resources-owner-items-after.jpg) ·
[Item detail](../artifacts/beta-polish-local/timetable-current/resources-owner-item-detail.jpg) ·
[Issue before](../artifacts/beta-polish-local/timetable-current/resources-owner-issue-before.jpg) ·
[Issue after](../artifacts/beta-polish-local/timetable-current/resources-owner-issue-after.jpg) ·
[Return before](../artifacts/beta-polish-local/timetable-current/resources-owner-return-before.jpg) ·
[Return after](../artifacts/beta-polish-local/timetable-current/resources-owner-return-after.jpg)

The synthetic owner's room-assignment form was inspected at 393px. Its three
access choices now form one labelled, single-choice group; selecting a temporary
item explains the later authorized issue-and-link step. Optional fields have
examples. In a fresh local browser tab, clicking an option and using the Down
arrow moved focus and the checked state through the three native web radios.
Nine focused accommodation tests and mobile type checking passed. No assignment
was reviewed or submitted; native VoiceOver/TalkBack and a populated room flow
were not checked. An already-open tab retained its earlier bundle, so the web
radio implementation was verified in a fresh tab rather than by reloading a
tab containing another person's work.
[Before](../artifacts/beta-polish-local/timetable-current/accommodation-assign-bottom-before.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/accommodation-assign-after.jpg) ·
[Keyboard focus](../artifacts/beta-polish-local/timetable-current/accommodation-assign-keyboard.jpg)

An academic timetable occurrence previously offered an activity-register URL
that returned an access error. It now links, when the existing occurrence and
workspace permissions allow, to the date-specific authorized register list;
actual activity occurrences retain their exact occurrence route. The local
synthetic teacher followed the new link to the intended date and opened a daily
participation-bridge register. The existing queue may initialize bounded
registers, so this check was confined to the isolated synthetic database. The
daily register now identifies itself as daily attendance and no longer displays
its synthetic midnight-to-midnight interval as a lesson time. Forty-four
focused schedule/attendance tests and mobile type checking passed; scheduled
session and native routes were not visually checked. No marks were submitted.
Its legacy class title still lacks a space in the running compiled backend and
is tracked separately; this UI change does not correct stored titles. A later
backend source fix uses the shared class formatter for newly generated daily
registers and presents an improved label for exact legacy-generated titles,
without rewriting stored history. Focused isolated PostgreSQL tests covered
class and coaching labels, detail and both queue paths, custom-title fallback,
cross-tenant denial, and a Simulation snapshot retaining its captured label
after the Live class changed. Backend typecheck and targeted lint passed. The
existing backend on port 56443 has not been restarted, so the improved backend
label has not been visually verified on port 8082.
[Denied route before](../artifacts/beta-polish-local/timetable-current/activity-register-denied.jpg) ·
[Link after](../artifacts/beta-polish-local/timetable-current/academic-session-register-link-after.jpg) ·
[Dated list](../artifacts/beta-polish-local/timetable-current/academic-session-register-list-after.jpg) ·
[Register before](../artifacts/beta-polish-local/timetable-current/activity-bridged-daily-register.jpg) ·
[Register after](../artifacts/beta-polish-local/timetable-current/activity-bridged-daily-register-after.jpg)

The synthetic teacher's class-practice empty state and editor, including its
optional details, were inspected without saving or publishing. They were left
unchanged. The running backend still returns the previously reported malformed
class label there; its source correction is not yet running in this preview.
[Practice list](../artifacts/beta-polish-local/timetable-current/class-practice-empty.jpg) ·
[Practice editor](../artifacts/beta-polish-local/timetable-current/class-practice-editor.jpg) ·
[Optional details](../artifacts/beta-polish-local/timetable-current/class-practice-optional.jpg)

The synthetic owner's assessment planning form was reviewed at 393px for both
class-led and course-led selection. The selectors now have visible labels and
the title and venue fields have examples. Client validation appears once near
Review rather than above the offscreen form; the action remained reachable
after scrolling when the new message extended the page. Twenty-seven focused
authoring/navigation/amendment tests and mobile type checking passed, followed
by fourteen authoring tests after a copy refinement. No assessment was saved.
The fixture had no configured cycle or course, so a populated review/save path,
native rendering and a real academic calendar remain unverified in this pass.
[Before](../artifacts/beta-polish-local/timetable-current/assessment-plan-before.jpg) ·
[Labels after](../artifacts/beta-polish-local/timetable-current/assessment-plan-after.jpg) ·
[Course choice](../artifacts/beta-polish-local/timetable-current/assessment-plan-course-after.jpg) ·
[Validation](../artifacts/beta-polish-local/timetable-current/assessment-plan-course-error-after.jpg)

The synthetic owner's visit editor was reviewed at 393px. The visitor identity
selector now has a visible label, and guest name and visit purpose have examples.
Both guest and campus-person variants were opened; no visit was confirmed.
Thirty-one focused visit tests and mobile type checking passed. Native rendering,
the populated contact/place flow and actual entry operations were not checked.
[Before](../artifacts/beta-polish-local/timetable-current/visits-arrange-before.jpg) ·
[Guest](../artifacts/beta-polish-local/timetable-current/visits-arrange-after.jpg) ·
[Campus person](../artifacts/beta-polish-local/timetable-current/visits-arrange-person-after.jpg)

Dining's date navigation was reviewed in the isolated owner preview at 393px
and 320px. Previous and next are labelled 44px controls; Today moves to a
separate row on narrow screens. Previous, next and Today changed the date in
the browser. The existing-system fields in service setup now have example
placeholders, and the empty place picker was inspected. Six focused Dining
navigation/operations tests, five Dining operations tests and mobile type
checking passed. No dining service was saved. Populated menus and native
rendering were not checked in this pass.
[Date before](../artifacts/beta-polish-local/timetable-current/dining-date-nav-before.jpg) ·
[393px](../artifacts/beta-polish-local/timetable-current/dining-date-nav-after-393.jpg) ·
[320px](../artifacts/beta-polish-local/timetable-current/dining-date-nav-after-320.jpg) ·
[Reference before](../artifacts/beta-polish-local/timetable-current/dining-reference-before.jpg) ·
[Reference after](../artifacts/beta-polish-local/timetable-current/dining-reference-after.jpg) ·
[Empty place picker](../artifacts/beta-polish-local/timetable-current/dining-place-empty.jpg)

The Dining responsible-person picker now has a clear search example and grouped
choices. In the isolated owner preview, a search filtered the synthetic list
and selecting a person returned that choice to the unsaved service form. Seven
focused Dining tests cover scope, eligibility, search, pagination reset,
selection and locked state; native rendering remains unverified. No service
was saved. A separate populated Dining fixture exists, but it was not opened in
this pass: the alternative hostname was rejected by the preview origin policy,
and the existing sessions were preserved.
[Picker before](../artifacts/beta-polish-local/timetable-current/dining-person-picker-before.jpg) ·
[Picker after](../artifacts/beta-polish-local/timetable-current/dining-person-picker-after.jpg)

In the isolated owner's movement workspace, the stable web accessibility tree
exposed the search, learner/staff choices, visitor actions and records heading;
an earlier partially loaded tree had omitted their names. Empty approvals and
records were reviewed without a movement. Visitor entry now shows labels for
visitor type and optional host, plus name, phone and purpose examples in
English and Hindi. The 393px preview confirmed that selecting a host changes
the explanation to a request for approval and keeps entry separate; neither
path was submitted. Twenty-nine focused Gate tests and mobile type checking
passed. Populated movement records and native screen readers remain unverified.
[Entry before](../artifacts/beta-polish-local/timetable-current/gate-visitor-entry-before.jpg) ·
[Entry after](../artifacts/beta-polish-local/timetable-current/gate-visitor-entry-after.jpg) ·
[Direct entry safeguard](../artifacts/beta-polish-local/timetable-current/gate-visitor-entry-safeguards.jpg) ·
[Host approval guidance](../artifacts/beta-polish-local/timetable-current/gate-visitor-host-after.jpg) ·
[Empty records](../artifacts/beta-polish-local/timetable-current/gate-records-empty.jpg)

The isolated owner's In & Out management page was inspected at 393px. Its
empty visitor and operating-record sections remained clear, and a synthetic
student search returned its empty result without issuing a pass or recording a
movement. Its former responsibility shortcut implied per-checkpoint scoping
but opened the staff directory. It now accurately describes Gate role setup and
opens the existing Roles and permissions list only for an administrator with
the contributed setup route. The browser confirmed that list offers the Gate
security starter; no role was created or assigned. Thirty-three focused Gate
tests and mobile type checking passed. Populated passes, decisions and native
rendering remain unverified in this pass.
[Empty management](../artifacts/beta-polish-local/timetable-current/gate-management-empty.jpg) ·
[Search](../artifacts/beta-polish-local/timetable-current/gate-management-search.jpg) ·
[Shortcut before](../artifacts/beta-polish-local/timetable-current/gate-management-access-before.jpg) ·
[Shortcut after](../artifacts/beta-polish-local/timetable-current/gate-management-access-after.jpg) ·
[Roles destination](../artifacts/beta-polish-local/timetable-current/gate-management-roles-destination.jpg)

The role-creation editor was also inspected without changing access. Its
starting-point and scope selectors now have visible labels, and the name and
description fields have examples. Eleven focused staff/Gate role tests and
mobile type checking passed. Permission selection, role review/save and native
rendering were not exercised in this visual pass.
[Before](../artifacts/beta-polish-local/timetable-current/role-create-before.jpg) ·
[After](../artifacts/beta-polish-local/timetable-current/role-create-after.jpg)

The report-scheme editor was reviewed at 393px. Term, class or course,
grading policy and approval choices now have visible labels, and scheme name
and code have examples. Both class and course-offering variants were opened;
the empty fixture had no active policy or term, so a populated review/save
path was not tested. Forty-one focused report/assessment tests and mobile
type checking passed. No scheme was saved; native rendering remains unverified.
[Before](../artifacts/beta-polish-local/timetable-current/reports-scheme-before.jpg) ·
[Class](../artifacts/beta-polish-local/timetable-current/reports-scheme-after.jpg) ·
[Course offerings](../artifacts/beta-polish-local/timetable-current/reports-scheme-course-after.jpg)

When no active grading policy is available, the scheme editor now offers an
explicit route to the Policies list. A fresh browser check first exposed a
back-navigation misclassification; after a narrowly scoped transition fix, a
clean form opened the Policies tab. With a synthetic name entered, the same
action showed the existing unsaved-changes guard, and Keep editing retained the
name. A further test initially found that the discarded name reappeared on
Back without a guard; the retained scheme editor now resets on confirmed
discard. A fresh browser test confirmed Leave → Policies → Back returned an
empty form. No scheme or policy was saved. One hundred eighty-nine focused
report, back-policy and browser-traversal tests and mobile type checking
passed. Native navigation was not visually exercised here.
[Shortcut](../artifacts/beta-polish-local/timetable-current/reports-scheme-policy-link.jpg) ·
[Destination](../artifacts/beta-polish-local/timetable-current/reports-scheme-policy-destination.jpg) ·
[Draft guard](../artifacts/beta-polish-local/timetable-current/reports-scheme-policy-guard.jpg) ·
[Discarded form](../artifacts/beta-polish-local/timetable-current/reports-scheme-discard-reset.jpg)

The grading-policy editor was inspected at 393px in percentage and GPA setup
and in the bands view. Its selectors now have visible labels and the policy
and new-grade fields have examples. Local validation appears beside the review
action or tab that triggered it; the bottom action remained reachable after
scrolling. Thirty-three focused report tests and mobile type checking passed.
No policy was created or activated. Existing policy edits, populated report
review and native rendering remain unverified in this pass.
[Setup before](../artifacts/beta-polish-local/timetable-current/reports-policy-setup-before.jpg) ·
[Setup after](../artifacts/beta-polish-local/timetable-current/reports-policy-setup-after.jpg) ·
[GPA](../artifacts/beta-polish-local/timetable-current/reports-policy-gpa-after.jpg) ·
[Validation after](../artifacts/beta-polish-local/timetable-current/reports-policy-validation-after.jpg) ·
[Review-tab validation](../artifacts/beta-polish-local/timetable-current/reports-policy-tab-error-after.jpg)

The Insights overview and attendance trends were visually checked at phone
width with a synthetic teacher. Empty attendance now says when no records
exist; excused-only records remain distinct because they are excluded from the
attendance denominator. A genuine zero attendance rate with a nonzero
denominator remains numeric. Fifty-eight focused Insights tests and mobile
type checking passed. Native rendering was not checked.
[Overview before](../artifacts/beta-polish-local/timetable-current/insights-zero-before.jpg) ·
[Overview after](../artifacts/beta-polish-local/timetable-current/insights-zero-after.jpg) ·
[Trends before](../artifacts/beta-polish-local/timetable-current/insights-attendance-detail-before.jpg) ·
[Trends after](../artifacts/beta-polish-local/timetable-current/insights-attendance-detail-after.jpg)

The account-security session list was checked in the phone-width local preview.
It now summarizes browser and device hints while retaining the exact received
user-agent in an expandable details control. Twenty-two focused account and
session tests and mobile type checking passed. No security action was taken;
native security behavior was not checked.
[Sessions before](../artifacts/beta-polish-local/timetable-current/security-sessions-before.jpg) ·
[Sessions after](../artifacts/beta-polish-local/timetable-current/security-sessions-after.jpg) ·
[Original details](../artifacts/beta-polish-local/timetable-current/security-sessions-details.jpg)

The App feedback field's example placeholder was visually checked in the
phone-width local preview. Nine focused account/availability tests and mobile
type checking passed. No feedback was sent; this pass did not test end-to-end
submission or native rendering.
[Feedback before](../artifacts/beta-polish-local/timetable-current/app-feedback-before.jpg) ·
[Feedback after](../artifacts/beta-polish-local/timetable-current/app-feedback-after.jpg)

At phone width, a synthetic teacher's Care view was checked before and after
hiding the section selector when Cases is the only available section. Safety
language and permissions were unchanged; no record was created. Thirty-eight
focused tests and mobile type checking passed. Multi-section and native views
were not visually checked in this pass.
[Care before](../artifacts/beta-polish-local/timetable-current/care-single-tab-before.jpg) ·
[Care after](../artifacts/beta-polish-local/timetable-current/care-single-tab-after.jpg)

At 393 px with a synthetic teacher, the empty Notifications view with expanded
preferences and the empty Calendar List view were also inspected without UI
changes. No preference switches were changed. Native views were not checked.
[Notification preferences](../artifacts/beta-polish-local/timetable-current/notifications-preferences.jpg) ·
[Empty Calendar list](../artifacts/beta-polish-local/timetable-current/calendar-list-empty.jpg)

Native devices and shared Live were outside this verification. Per-campus
context and authority, bulk setup and expanded academic variants require
further implementation. The campus editor and
organization changes still require their own rendered interaction checks.

## Two-client follow-up verification

The December 14 follow-up ran on the isolated loopback development preview at
port 8082. The earlier client reports identify the starting cases. The evidence
below comes from this follow-up.

| Finding | Current evidence | Boundary |
| --- | --- | --- |
| Governance duplicate founder | The previous compiled API linked the proposal to a second person in the regression case. The updated compiled API reuses the verified founder and preserves the same Areas access. Migration 329 rebound two narrowly matched synthetic proposals. The normal migration command revalidated its checksum. | Other identity conflicts still fail closed. The generated passive person and audit history are retained. No shared database was migrated. |
| Insights and assessment draft recovery | The old backend returned PostgreSQL 42803 from published results aggregation. The current handler returned 200 and kept scheduled class assessments in their own seven-day, campus-filtered list. Compiled HTTP reproduced the same-day class-test refusal, moved the draft into a valid future period, and scheduled it. It also verified stale revision and authority refusals and audited cancellation. | Examination arrangements retain their own editor. Chrome saved a revised draft time, cancelled the draft with a reason, and opened Campus Setup from the empty exam-room state. |
| Desktop setup and Organization | Chrome at 1280×800 saved the campus and its child place, confirmed the campus label and time zone, and added a node to the local draft with the sheet closed. A second open and explicit discard also closed cleanly. | The current left-sidebar layout passed these click tests. Other reported route and viewport combinations have separate coverage. |
| Notifications | Chrome sent the authenticated bulk request for two synthetic informational updates, verified the saved read states and saw the header badge clear. PostgreSQL tests checked repeat requests, current visibility, and preservation of typed attention. | The change adds a bulk read action. New escalation rules, user preferences and broader delivery coverage are open. |
| Virtual Campus | Chrome simulated a map lookup 503 and clicked Start from blank canvas. Drawing worked without the provider, and returning from source intake retained the drawing. An additional 390 px Chrome run linked the existing room without a duplicate, browsed room and equipment search, and opened PDF and DXF previews. A shared test checks twelve default shape placements for overlap and bounds. | Provider uptime, image analysis and native drawing were outside this test. |
| Attendance and Work | Projection tests verify the exact current recorder link even before a register exists, and no register creation by the navigation-only projection. Facilities database tests verify that authorized urgent repair work has its source title and urgency. | Today continues to show scoped activities and assigned work. A campus-wide operations dashboard and broader participant-role coverage are open. |
| Accommodation | PostgreSQL tests record move-in, show occupancy in the authorized room record and list, refuse an unrelated reader, and return the count to zero on move-out. Chrome recorded a move-in and showed Occupied on the stay and in the room list, with a Resources handoff. | The room count reports observed use. Creating and returning actual temporary-item custody remains with Resources, and automatic key issue is open. |
| Enrollment | At 1280×800 Chrome opened Academic structure from intake and returned to the same enrollment route. Two reviewed enrollments succeeded in sequence, with the form cleared and the next roll number obtained from the server. | Native rendering and device acceptance are open. |

[Desktop Campus Setup](../artifacts/beta-polish-local/client-followup-campus-save-desktop.png) ·
[Organization](../artifacts/beta-polish-local/client-followup-organization.png) ·
[Notifications after](../artifacts/beta-polish-local/client-followup-notifications-after.png) ·
[Assessment edit](../artifacts/beta-polish-local/client-followup-assessment-edit-time.png) ·
[Manual canvas](../artifacts/beta-polish-local/client-followup-map-manual.png) ·
[Indoor browser receipt](../artifacts/beta-polish-local/client-followup-indoor-review-browser.json) ·
[Enrollment form reset](../artifacts/beta-polish-local/client-followup-enroll-another.png) ·
[Room occupancy](../artifacts/beta-polish-local/client-followup-accommodation-room-occupied.png).

The later follow-up verified [individual bed status](#accommodation-named-bed-status),
[resource editor error cleanup](#resource-loan-validation-state), exact indoor
fixture linking under [Virtual Campus audit verification](#virtual-campus-audit-verification),
and the remaining [Gate corrections](#gate-movement-corrections). This is a
local defect closeout. Accommodation room and bed CSV registration, additional
escalation rules, signed transcripts and provider acceptance remain separate
deliverables. Temporary access still requires an actual Resource Loans issuance
and a verified link to the stay. Dates and room assignments do not imply custody.

The focused backend run passed 97 tests across nine suites. Another ten
Governance and catalogue tests passed, plus seven retained Governance lifecycle tests
on the current isolated HTTP harness. Three isolated copy-on-write
world checks passed for Accommodation and assessment results. The Expo suite
passed 2,204 checks, TypeScript checks passed, and Expo exported web, iOS and
Android bundles. Simulation conformance verified revision 487. The installed tools lacked iOS simulator support and Android ADB. No physical
device run or production distribution was performed.

### Operational notifications and teaching without app access

A new Dining regression reproduced the missing bell entry after an authorized
issue handoff. The corrected workflow stores one neutral update for the exact
handler, linked to the accepted event. Resources records neutral updates for
equipment issue, return, return correction and due-date change. Each bell read
rechecks the existing source permissions. Partial returns remain distinct from
completed returns, and reading an update does not close the work. A global count
of unread informational updates keeps the bulk control available when those
updates are outside the loaded page. The count test preserves unread typed
attention after bulk reading.

Teaching Feedback now accepts an active teaching-profile person without a
login. Migration 330 retains the existing account reference and adds the
institution-scoped person reference. Integration tests verify publication to
eligible learners, out-of-campus and non-teaching subject refusals, and
suppression after a single response. Expo selection sends the exact person
reference. [Dining notification](../artifacts/beta-polish-local/operational-bell-dining.png) ·
[Feedback request](../artifacts/beta-polish-local/operational-bell-feedback.png) ·
[Borrower’s exact record](../artifacts/beta-polish-local/operational-bell-resources.png).

The source and PostgreSQL run passed 44 tests. The compiled Dining and Resources
HTTP suites passed alongside the bell and Teaching Feedback suites in a 24-test
overlapping check. Five copy-on-write Dining and Resources tests passed.
TypeScript checks and all 2,205 Expo tests passed. Expo exported web, iOS and
Android. Chrome at 390 px opened the exact Dining report from the bell and
verified its stored read status. It also opened the borrower’s exact checkout
from the bell and published a Teaching Feedback request for an offline teacher
using the institution time zone. The current conformance revision is 490. This round did not
run on installed devices or shared Live.

### Shared workspace navigation at desktop heights

At 1280×245, scrolling the sidebar until More was reachable originally moved
the Resources heading from y=92 to y=54. The sidebar now scrolls within the
workspace shell. The same browser check kept that heading at y=92, and a
click opened More. The change is confined to the shared sidebar layout in
Live and Simulation. It does not change selected-world routes, data, actor
authority, or the native phone dock.

Chrome checked seven routes across seven viewport sizes. All 49 layout
checks passed, including desktop sidebar and compact dock behavior on
either side of the breakpoint. Twenty-one combinations also checked whether
visible actions could receive a click without intersecting the navigation.
Actual clicks opened the Resources issue editor and the Accommodation room
editor at both 1280×800 and 1440×900. Neither editor submitted a command.
This fixture did not exercise every action in Policies, Account, In & Out,
or Today.

[Reproduced failure](../artifacts/beta-polish-local/desktop-short-before-fix.json) ·
[Viewport matrix and navigation receipt](../artifacts/beta-polish-local/desktop-control-matrix.json) ·
[Editor click receipts](../artifacts/beta-polish-local/desktop-cta-browser.json) ·
[Short desktop screenshot](../artifacts/beta-polish-local/desktop-short-scroll.png).

All 2,205 Expo tests and the mobile TypeScript check passed, and Expo
exported web, iOS and Android. Simulation conformance passed at revision
491 after reviewing the frontend-only drift. The browser checks passed again
after restarting the isolated preview. Rendered native and Simulation checks
are open for this pass.

### Daily Plan teaching appointments without an app account

The PostgreSQL regression published a recurring teaching period for an active
staff person without a login. Starting a dated draft originally returned a
null teacher name and no person identity. Migration 331 adds the exact
institution-scoped person reference to Daily Plan periods. The draft, effective
schedule, published occurrence and Model Core period evidence now retain that
reference. The occurrence lists the person as the lead without creating an
attendance recorder, reviewer or app-based coverage response.

The integration check exercised an omitted person field from an older client,
a foreign ID, an overlapping appointment, a publication replay and an
ineligible coverage response. Existing account-based teacher responses,
attendance authority and accepted coverage regression suites also ran. The
copy-on-write test published both timetable and daily changes with changed
lesson materials in one selected run and found neither publication in the
source.

Chrome at 390 px opened the applicable day from a real recurring publication,
confirmed and reselected the exact teacher in the shared picker, saved changed
materials and published through the existing confirmation. A fresh API read
verified the exact person, null teacher account and saved materials.
[Browser receipt](../artifacts/beta-polish-local/daily-plan-offline-browser.json) ·
[Teacher picker](../artifacts/beta-polish-local/daily-plan-offline-picker.png) ·
[Published day](../artifacts/beta-polish-local/daily-plan-offline-published.png).

The three focused backend suites passed 32 tests. The separate copy-on-write
schedule run passed all 13 tests, including the gated selected-world case.
Both TypeScript checks and all 2,205 Expo tests passed. Expo exported web, iOS
and Android, and Simulation conformance passed at revision 493. The browser
used an isolated database on port 8082. Native devices, rendered Simulation,
production and protected-storage Git checks were outside this pass.

### Notification preferences

The previous compiled app returned 404 for the authenticated preference read.
Migration 332 adds an account-owned setting and classifies earlier routine
entries only when their retained event identifies the eligible domain action.
The bell uses the choice for the list, unread counts and bulk read. Muting
does not mark a row read. A changed due date, newly assigned work and protected
care remain visible under their current source policy. A source revocation
still removes the record.

The switches keep stable accessible labels. A server revision precondition
guards simultaneous choices from two devices, and the mounted recovery test
checks the current setting after a lost response without issuing another
write. [W3C switch pattern](https://www.w3.org/WAI/ARIA/apg/patterns/switch/) ·
[HTTP conditional-write rationale](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1).

Chrome at 390 px used an actual synthetic equipment issue and due-date
change. Turning off the routine category removed the issue update and reduced
the header badge. The due-date update remained visible. Reload confirmed the
saved choice, and re-enabling restored the original unread issue.
[Browser receipt](../artifacts/beta-polish-local/notification-preferences-browser.json) ·
[Muted category](../artifacts/beta-polish-local/notification-preferences-muted.png) ·
[Restored category](../artifacts/beta-polish-local/notification-preferences-restored.png).

The combined PostgreSQL and compiled HTTP run passed 25 tests. The separate
copy-on-write bell run passed 10, including a branch-only preference edit
with unchanged Live state and no captured preference for a foreign actor.
TypeScript and all 2,206 Expo tests passed. Web, iOS and Android exports built.
The refreshed isolated preview uses conformance revision 495. Rendered native
and Simulation, channel delivery preferences, and escalation rules remain
outside this pass.

### Notification trail

The isolated coaching account initially had 21 unread notifications, five of
which pointed to Messages. Following the tab and module markers opened the
exact staff announcement. The bell fell to 20 and Messages to four. Reading
the remaining Messages updates in a separate authenticated session changed
the open browser to 19/three and then 16/zero without reloading. The Messages
marker disappeared while its two outstanding actionable items and other
areas' unread markers remained. Desktop and 393 × 852 mobile layouts were
visually checked. [Mobile areas](../artifacts/implementation-completeness/notification-trail/mobile-areas.jpg),
[live branch updates](../artifacts/implementation-completeness/notification-trail/mobile-messages-live.jpg),
[cleared module](../artifacts/implementation-completeness/notification-trail/mobile-areas-cleared.jpg),
[desktop](../artifacts/implementation-completeness/notification-trail/desktop-areas-cleared.jpg).

Focused PostgreSQL bell parity and event-isolation suites passed 24 cases
with one optional Simulation-only case skipped. The tests verify current
source and institution scope, stable grouping, read acknowledgement, and
recipient-only refresh signals on the existing event envelope. Both TypeScript checks,
backend build, production web export and all 2,512 Expo tests passed. The
separate real PostgreSQL commit/wake and selected-campus replay suites passed
three cases with one optional case skipped. [Audit receipt](../artifacts/implementation-completeness/notification-trail/verification.json).

### Policy acknowledgements in Today and Work

The previous compiled API exposed a required administrator acknowledgement
in the published policy library while returning no corresponding Work item.
The policy library and Work now use the same current publication and
membership checks. One item represents the account's acknowledgement of the
exact policy revision, even when the account matches several audience roles
or has several children. The administrative policy review date remains
separate from the personal acknowledgement.

Chrome at 390 px published a policy for a synthetic administrator. It
appeared in campus-filtered Today and Work. Selecting the Work item opened
the exact published revision, and acknowledging it cleared that person's
item and reduced the attention count. Compiled HTTP verified that another
recipient retained their task and an audience-excluded learner received
none. PostgreSQL verified retired-revision exclusion, multiple-child and
multiple-role behavior, current membership revocation and separate review
deadlines. The selected-world case acknowledged a teacher's retained item
only in its isolated run, with the teacher's Live task still outstanding.

[Browser receipt](../artifacts/beta-polish-local/policy-acknowledgement-work-browser.json) ·
[Today attention](../artifacts/beta-polish-local/policy-acknowledgement-work-today.png) ·
[Saved acknowledgement](../artifacts/beta-polish-local/policy-acknowledgement-work-acknowledged.png).

The focused backend suites passed 138 tests. The compiled suite passed four,
including the selected-world case. Both TypeScript checks and all 2,206 Expo
tests passed. Expo exported web, Android and iOS. The isolated preview on
port 8082 uses conformance revision 497. Native devices, rendered Simulation,
production and protected-storage Git checks were outside this pass.

### Active class and Dining time windows on Today

The previous compiled API returned the active teaching period in the teacher's
timetable and omitted it from Today. It was a retained legacy period without a
Model Core occurrence. Today now reads the effective published legacy row for
the authorized teacher, enrolled learner or exact guardian relationship when
the retained occurrence is absent. Integration checks verified the assigned
teacher, both learner views, the unrelated teacher refusal, campus filtering and
closure behavior. The read created neither an attendance register nor an
occurrence. A unit check confirms that a retained Model Core occurrence takes
precedence over the same timetable period.

Dining also omitted an owned weekly service whose venue-local date was already
the next day. The read now resolves each plan's civil dates against the
institution's requested instant window, preserves exact date overrides and
cancellations, and links to the date in the venue's time zone.

Chrome at 390 px verified the active class for a teacher and guardian, followed
their timetable links and checked that the other campus hid the class. A
separate synthetic Dining publication appeared under Now at the correct campus.
Open dining reached its exact venue date. The card reported planned service hours.
[Class browser receipt](../artifacts/beta-polish-local/today-active-class-browser.json) ·
[Teacher's Today](../artifacts/beta-polish-local/today-active-class-teacher.png) ·
[Guardian's exact period](../artifacts/beta-polish-local/today-active-class-guardian.png) ·
[Dining browser receipt](../artifacts/beta-polish-local/today-active-dining-browser.json) ·
[Dining on Today](../artifacts/beta-polish-local/today-active-dining.png).

The eight focused suites passed 98 tests. Separate copy-on-write checks
confirmed that a selected-world closure suppresses its retained lesson with
Live unchanged, and a branch-only Dining publication appears in that world's
overlapping day window. Both TypeScript checks and all 2,206 Expo tests
passed. The refreshed isolated preview uses conformance revision 498.
Rendered native, rendered Simulation, and production were outside this pass.

### Protected-care Work ownership

The previous compiled preview showed no action for the assigned administrator
on Today and incorrectly put the case on the intake-only reporter's Work list.
The Requests compatibility queue and the Today/Work projection now use one
Student care owner read. Only a current active account with the exact full
owner assignment receives a neutral action for an open case. The action links
to the current revision, follows an accepted handover and clears on closure.
Case notes, student details, categories and reporting decisions are absent
from ordinary Work. Existing Assistant filters continue to exclude exact
protected case links and work items.

Compiled authenticated HTTP verified one owner action, no reporter or
unrelated staff action, no former owner action or detail after handover,
and removal on closure. Acknowledging the typed notification did not clear
the work assignment. Seven protected-care continuity checks passed, including
actual copy-on-write recovery and the Requests-to-Work projection in the
selected branch. Live and the sibling retained their original Work.

Chrome at 390 px verified both Today and Work, opened the same exact case
from each and verified that closure removed it. [Browser receipt](../artifacts/beta-polish-local/protected-care-work-browser.json) ·
[Today](../artifacts/beta-polish-local/protected-care-work-today.png) ·
[Work](../artifacts/beta-polish-local/protected-care-work-queue.png).

All 182 focused backend tests, both TypeScript checks, 2,206 Expo tests, and
Web, iOS and Android bundle export passed. The isolated 8082 preview uses
conformance revision 500. No rendered
native, hosted delivery, automatic escalation or real care operations were
tested in this pass.

### Published report packet export

The learner and guardian result views already rendered individual marksheets.
The staff release view now offers both individual and packet print or PDF export
for published releases. Both reuse the individually published layouts and the
existing authorized batch endpoint. The source is refetched once at export.
The client verifies the selected release revision and every requested learner
before rendering. Groups are bounded to 40 reports, and each learner starts on
a new A4 page. A stale, missing, unpublished or oversized selection produces no
document. The frozen grading policy and withheld-result redaction still apply.

Chrome at 390 px printed an authorized two-learner course release created
through the real assessment and report services. The PDF has two A4 pages.
PDF text extraction and visual inspection found exactly one learner per page,
the saved 86.00% result and the named institution. Individual export produced
only the selected learner. A print-time access denial closed the blank popup,
and a learner account was refused the staff endpoint. Browser automation captured the app's print markup and used Chromium's PDF
renderer. The operating-system printer dialog was outside this check.
[Browser receipt](../artifacts/beta-polish-local/report-packet-browser.json) ·
[Release screen](../artifacts/beta-polish-local/report-packet-screen.png) ·
[Synthetic packet](../artifacts/beta-polish-local/report-packet-two-learners.pdf).

All 39 focused backend checks, 2,208 Expo tests, and Web, iOS and Android bundle
exports passed. The selected-world academic offering test also passed, verifying
source report publication in one copy-on-write branch with Live and its sibling
unchanged. Mobile unit tests verified the packet's Simulation label and rejection
when the selected environment changes during the read. Native print and share
sheets, rendered Simulation export, and signed transcript issuance
remain unverified or outside this report-card slice. The isolated 8082 preview
runs conformance revision 501.

### Routine academic catalogue saves

Chrome on the previous preview required Review then Confirm for a new subject.
The updated form saved a new term, class and subject directly, and saved an
unlinked edit with `confirmed=false`. A linked class modification made no
write during review. The explicit impact confirmation sent the reviewed revision
and reason with `confirmed=true` and saved through the existing command owner.
In a separate recovery step the committed subject response was dropped. Reload
and explicit recovery replayed the identical request, and the catalogue contained
one exact subject. The same backend still requires review for linked records.
Five backend cases passed, including selected-world isolation. Expo type checks,
2,222 mobile tests, all three Expo platform exports and conformance revision
533 passed. The isolated 8082 web preview runs Metro with reloads enabled.
Native rendering and hosted deployment were outside this check.
[Chrome receipt](../artifacts/beta-polish-local/academic-routine-save-browser.json) ·
[Previous two-step flow](../artifacts/beta-polish-local/academic-routine-save-before.png) ·
[Direct save](../artifacts/beta-polish-local/academic-routine-save-subject.png) ·
[Linked review](../artifacts/beta-polish-local/academic-routine-save-linked-review.png) ·
[Checks](../artifacts/beta-polish-local/academic-routine-save-checks.txt).

### Academic transcript export

The previous compiled API returned HTTP 404 for transcript packets. Staff can
now print one learner or the visible learners from a published release. The
fresh read verifies the administrator, institution, release revision and exact
learner selection. Learners and linked guardians use their authorized published
report source. The export includes the latest published result per scheme with
its recorded grading rules and source reference. It leaves withheld values
hidden and performs no new grading or issuance.

Chrome at 390 × 844 printed two real synthetic report releases per learner in
the same term. The two-learner PDF had one learner per page. Individual export
contained only the selected learner. The learner could print their own report
history and received HTTP 403 on the administrator route. PDF text extraction
and visual rendering confirmed the institution name, results, source releases
and unsigned footer. Unit checks cover reports from separate years. PostgreSQL
checks cover a superseded result, stale revision, permission denial, draft
refusal and an exact read inside a copy-on-write branch. Eight backend tests,
2,222 mobile tests, type checks, the isolated compile and conformance revision
530 passed. The native print sheet and signed issuance were outside this run.
[Chrome receipt](../artifacts/beta-polish-local/transcript-browser.json) ·
[Two-learner PDF](../artifacts/beta-polish-local/transcript-two-learners.pdf) ·
[Individual PDF](../artifacts/beta-polish-local/transcript-individual.pdf) ·
[Checks](../artifacts/beta-polish-local/transcript-checks.txt).

### Reviewed staff CSV intake

The staff directory previously offered individual intake only. The enrollment
and neutral People importers did not create staff Work Profiles. The staff
directory now accepts a CSV file or pasted CSV, reviews the primary campus and
effective date, and requires explicit decisions for matching names. Selected
rows use the current staff intake service within a single transaction.

Chrome at 390 px selected a synthetic CSV file with a quoted designation,
confirmed an exact existing person alongside a new person, and submitted the
batch. The test dropped the server's success response, reloaded the app and
recovered the original two-profile receipt. Its link opened the new person's
employment onboarding screen. [Browser receipt](../artifacts/beta-polish-local/staff-csv-browser.json) ·
[Staff review](../artifacts/beta-polish-local/staff-csv-review.png) ·
[Receipt](../artifacts/beta-polish-local/staff-csv-receipt.png).

Authenticated HTTP verified concurrent identical retries, changed-payload
conflict, teacher and foreign-institution denial, and a failure on the second
row that rolled back both the new person and work record from the first.
A real copy-on-write branch retained two branch-local profiles and the exact
receipt. Live and the sibling kept their original staff, placements and access.
The new HTTP test, all 16 staff regressions and all 14 person-attachment
checks passed. The staff regression suite now uses the isolated compiled HTTP
harness. Both TypeScript checks, 2,211 Expo tests and Web, iOS and Android
bundle export passed. The isolated preview uses conformance revision 502.

Native file picking, rendered Simulation and device acceptance remain
unverified. Activation, role assignment and invitations retain their own
screens and are outside CSV intake.

### Reviewed staff activation and first role

A staff profile in onboarding now offers **Activate and assign role** above
the detailed employment editor. The administrator attests to the named
remaining checks, chooses the role and scope, and confirms both in one
review. The start date defaults to the current institution day. The same
employment and role services record both changes in one transaction.
Individual checks and assignments can still be handled separately.
[Review pattern](https://design-system.service.gov.uk/patterns/check-answers/) ·
[PostgreSQL locks](https://www.postgresql.org/docs/17/explicit-locking.html).

Compiled authenticated HTTP exercised an exact four-check activation with a
class role, concurrent retries, changed-payload conflict, a missing check and
staff permission denial. A stale role revision left the prior profile status,
checks and assignments intact. The optional account check stayed incomplete
for the new non-login staff member.

Chrome at 390 px verified the date default, unchecked attestation guard and
one combined confirmation with an institution role. A dropped committed
response and browser reload recovered the original reply and one assignment.
[Browser receipt](../artifacts/beta-polish-local/staff-activation-browser.json) ·
[Review](../artifacts/beta-polish-local/staff-activation-review.png) ·
[Active Work Profile](../artifacts/beta-polish-local/staff-activation-completed.png).

All 18 compiled HTTP checks, 14 person-attachment checks and 9 staff-leave
Work checks passed. The person-attachment test completed the combined command
and exact replay in a real copy-on-write world and verified no corresponding
assignment in Live or a sibling. The leave checks reflect the founder's
existing Work Profile, keeping personal staff work visible separately from
review authority before and after reviewer handover. Both TypeScript checks,
2,212 Expo tests and all three platform bundles passed. The isolated preview
uses conformance revision 505. Native rendered controls and hardware
acceptance remain unverified.

### Urgent repair acceptance follow-up

Repair settings now allow optional timed acceptance reminders for the exact
handler and escalation to a different coordinator on new urgent reports.
The rule stays with the report, routine reports are excluded, and the
notifications contain generic guidance without the issue description.

Migration 333 ran against the isolated fixture database. Thirteen Facilities
database cases passed, including due times, overlapping worker calls, distinct
recipients, duplicate delivery and visibility after acceptance. The real COW
case advanced the standard worker to the configured virtual minute, produced
one run-local bell update across repeat ticks and left Live and a sibling
without matching ledger rows. The compiled authenticated HTTP and realtime
checks passed. HTTP exercised the bell for both exact recipients, inaccessibility
to an unrelated account and withdrawal after acceptance. The earlier compiled
preview reproduced a stale Work assertion that expected an authorized handler
to see a generic title. The updated assertion checks the requested Work title
for the handler and a missing item for the unrelated account. The bell remains
neutral.

Chrome at 390 × 844 opened the follow-up settings and rejected an equal
threshold pair before sending a request. Editing the interval cleared the
validation warning. One successful save returned to Repairs, and a new
settings read and page reload preserved both exact values.
[Browser receipt](../artifacts/beta-polish-local/repair-acceptance-follow-up-browser.json) ·
[Settings screenshot](../artifacts/beta-polish-local/repair-acceptance-follow-up.png).

Backend compilation and type checks, the mobile TypeScript check, all 2,213
mobile tests, Expo web/iOS/Android exports and Simulation conformance revision
507 passed. Native rendering, physical devices and production rollout remain
unverified. Timed escalation for other domain owners is outside this repair
rule.

### Overdue equipment return reminders

The previous compiled preview showed a synthetic equipment loan as Overdue
without a bell reminder. After migration 347, the existing worker recorded one
notice for the current borrower and one for the authorized custodian. The
PostgreSQL checks covered simultaneous worker calls, rechecking the due date,
partial and full returns, and access revocation. Rescheduling hid the old
reminder. A new overdue deadline could generate a new pair. Copy-on-write
verified current recipient visibility in the selected branch, with no matching
notice in Live or a sibling. Seventeen focused backend tests, backend type
checking, the isolated compile and conformance revision 531 passed.

Chrome at 390 × 844 checked both accounts and opened the exact loan from the
borrower's bell. The link marked the reminder read. After staff recorded the
return through the owning endpoint, both accounts stopped seeing the overdue
reminder. The isolated preview exercised an explicit worker tick. Production
worker cadence, external delivery and native interaction were outside the run.
[Browser receipt](../artifacts/beta-polish-local/resource-loan-due-browser.json) ·
[Borrower bell](../artifacts/beta-polish-local/resource-loan-due-borrower-bell.png) ·
[Exact loan](../artifacts/beta-polish-local/resource-loan-due-exact-loan.png) ·
[Checks](../artifacts/beta-polish-local/resource-loan-due-checks.txt).

### Temporary access issue from a stay

The previous browser check ended at a generic Resources handoff. A current
stay that needs temporary access now opens the existing issue form with the
exact resident. The operator chooses the physical item, confirms custody, and
returns to Accommodation to link that saved issue. The return remains
outstanding after the link. [Earlier move-in proof](../artifacts/beta-polish-local/client-followup-accommodation-move-in.png).

Chrome on the isolated 390 × 844 preview issued one selected key, dropped the
committed response, recovered the exact loan after reload, and linked it with
one separate accepted request. The saved link named that same loan and
preserved its outstanding return.
[Browser receipt](../artifacts/beta-polish-local/stay-access-browser.json) ·
[Issue](../artifacts/beta-polish-local/stay-access-review.png) ·
[Link review](../artifacts/beta-polish-local/stay-access-link.png).

Migration 334 ran on the isolated database. Twenty focused backend checks
passed, including compiled HTTP refusal for a different borrower, stale
stay, unrelated caller and a second issue while linkage was pending. The test
also linked the exact recovered loan, refused closure before return and closed
after recorded return. Two actual COW cases passed. The source-bound issue,
exact replay and link ran in one branch and left Live and the sibling without
a corresponding loan. Backend and mobile TypeScript checks, all 2,213 mobile
tests, three Expo platform exports and conformance revision 509 passed.
Native rendering and hardware handover remain outside this verification.

### Resource loan validation state

Chrome submitted an unchanged due date to the ordinary loan endpoint and
received the actual HTTP 422. Cancelling the editor cleared the refusal.
Opening Record return showed no stale error. Reading the same loan confirmed
its due time and revision were unchanged.
[Browser receipt](../artifacts/beta-polish-local/resource-form-error-browser.json) ·
[Return editor](../artifacts/beta-polish-local/resource-form-error.png).

### Accommodation named bed status

The previous room detail reported one of three sleeping places occupied, while
all three named beds displayed Active. Chrome at 390 px confirmed the corrected
room displayed Occupied, Reserved and Vacant for the exact beds. After the
matching move-out and reload, the room count returned to zero. Only the
discharged bed became Vacant and the other resident's reservation stayed intact.
The HTTP bed projection excluded resident identity. The integration cases also
covered an offer, an expired booking window, an overdue physical occupant,
unsettled temporary access and a denied reader. In the selected-world suite an
authorized board read saw the branch-created beds, and neither Live nor the sibling
could open that room. The read adds no custody operation or schema migration. Backend and Expo types,
2,222 mobile tests and conformance revision 534 passed.

[Browser receipt](../artifacts/beta-polish-local/accommodation-bed-status-browser.json) ·
[Occupied and reserved beds](../artifacts/beta-polish-local/accommodation-bed-status-occupied.png) ·
[After move-out](../artifacts/beta-polish-local/accommodation-bed-status-returned.png) ·
[Checks](../artifacts/beta-polish-local/accommodation-bed-status-checks.txt).

### Gate movement corrections

In & Out management previously showed recent movements with a notice that
there was no correction action. Authorized administrators can now withdraw the
latest effective student entry or staff movement with an explicit reason.
The original remains in the log, labelled Corrected. A pickup exit linked to
its exact handover can also be corrected. Arranged visits allow correction of
their latest observed headcount.

The 26 focused Gate and visitor checks passed. They cover original record
retention, unchanged attendance and pickup evidence, current gate state,
earlier versus current day totals, and the exact actor and request replay.
The real COW test superseded the observation in one branch at its virtual
time, preserving the accepted original and absence of a correction in Live
and a sibling. The separate legacy attendance-grain integration lacked the
required `cis` timetable fixture in the isolated database and stopped at
fixture discovery. Its assertions did not run.

Chrome on the isolated preview intentionally dropped a committed staff
correction response. After reload the app recovered the receipt, displayed
the original exit as Corrected and returned the prior entry as current.
[Browser receipt](../artifacts/beta-polish-local/gate-movement-correction-browser.json) ·
[Review](../artifacts/beta-polish-local/gate-movement-correction-review.png) ·
[Recovered result](../artifacts/beta-polish-local/gate-movement-correction-recovered.png) ·
[Integration and build evidence](../artifacts/beta-polish-local/gate-movement-correction-checks.txt).

The backend and mobile type checks, 2,214 mobile tests, all three Expo platform
bundles and Simulation conformance revision 512 passed. Native rendering and
production deployment remain unverified.

#### Checkpoint visitor movement correction

The compiled baseline returned HTTP 400 for a synthetic checkpoint visitor
correction and retained the checkout. Chrome at 390 × 844 required a correction
reason, submitted one correction, lost its committed response, and recovered
it after reload. The original checkout remained visible, the visitor returned
to Inside, and a later physical checkout succeeded. Integration checks also
covered entry correction, host decision replay, old pass rejection, and stale
or unauthorized requests. A real copy-on-write check preserved Live and sibling
state. The focused backend run passed 23 tests with one branch-fixture case
skipped. The separate copy-on-write suite passed, as did 2,218 mobile tests
and the web, iOS and Android exports. Native rendering remains unverified.
[Browser receipt](../artifacts/beta-polish-local/visitor-movement-correction-browser.json) ·
[Review](../artifacts/beta-polish-local/visitor-movement-correction-review.png) ·
[Recovered result](../artifacts/beta-polish-local/visitor-movement-correction-recovered.png).

#### Pickup exit correction

The isolated Gate suite reproduced the refusal to correct an exit whose
handover was completed. Current Gate and Departure checks cover the exact
handover and revision, stale review, permission denial, exact replay, retained
history, restored entry, and refusal of the consumed pass. A linked residential
outing returned to Approved and required fresh readiness plus a new pass before
a later attested departure. The real copy-on-write test corrected a synthetic
exit in the selected branch while Live and the sibling kept their original
readiness, credentials and lack of a handover. Older handovers without an exact
Gate event reference still require separate school review.
Chrome on the isolated 390 × 844 preview lost the committed correction response,
reloaded, and recovered the exact receipt with one POST. The original exit was
labelled Corrected, the learner's current Gate state returned to In, Departure
showed Planned, and the consumed QR remained rejected. Native rendering was
not tested for this change.
[Browser receipt](../artifacts/beta-polish-local/pickup-exit-correction-browser.json) ·
[Review](../artifacts/beta-polish-local/pickup-exit-correction-review.png) ·
[Recovered result](../artifacts/beta-polish-local/pickup-exit-correction-recovered.png) ·
[Integration and build evidence](../artifacts/beta-polish-local/pickup-exit-correction-checks.txt).

#### Arranged-visit headcount correction

The previous compiled API refused a correction with HTTP 400 and retained the
original headcount of eight. The current PostgreSQL suite checked membership,
stale or mismatched observations, unchanged-count refusal, immutable original
history, private reason handling, and an exact receipt still readable after a
later movement. A real copy-on-write branch corrected a recorded headcount
while Live and its sibling kept their original observations. Staff review keeps
the planned party size, original direction, and recorded time.

Chrome at 390 × 844 changed the synthetic count from eight to nine and kept
ten expected. It recovered the saved correction after an intentionally lost
response and a reload, with one correction POST. The visit history displayed
the original eight and the corrected nine. Backend and mobile types, the
isolated build, 12 backend cases, 17 mobile Gate cases and Simulation conformance
528 passed. This run did not exercise native screens or a production account.
[Browser receipt](../artifacts/beta-polish-local/visit-count-correction-browser.json) ·
[Review](../artifacts/beta-polish-local/visit-count-correction-review.png) ·
[Recovered result](../artifacts/beta-polish-local/visit-count-correction-recovered.png) ·
[Integration and build evidence](../artifacts/beta-polish-local/visit-count-correction-checks.txt).

### Operational role starters

The baseline browser showed existing roles and a blank choice, with no
Maintenance lead starter. The current editor offers Hostel warden, Maintenance
lead, Gate security and Mess manager as editable drafts. Each starts with
one action family at the existing institution scope. Counsellor appointments
open the protected Care team screen when the current manifest grants that
authority.
[Baseline](../artifacts/beta-polish-local/operation-role-presets-before.png).

Chrome on the isolated 390 × 844 preview selected Maintenance lead, reviewed
the institution scope and repair intake action, saved the role, and separately
assigned its exact revision to an existing staff profile. No role was written
before review. It also followed the separate link to Care team.
[Browser receipt](../artifacts/beta-polish-local/operation-role-presets-browser.json) ·
[Role review](../artifacts/beta-polish-local/operation-role-presets-review.png) ·
[Assignment](../artifacts/beta-polish-local/operation-role-presets-assignment.png).

All 31 compiled staff and role-policy checks passed. HTTP exercised all four
presets through the normal role writer, refused campus-only scopes and a
general safeguarding grant, and checked Gate authorization before creation,
after separate assignment and after revocation. The actual COW test granted
Gate operation only after appointment in the branch and preserved the Live
and sibling permissions. Backend and mobile type checks, 2,214 mobile tests,
all three Expo exports and Simulation conformance 513 passed. Native rendering
and production rollout remain unverified.
[Integration and build evidence](../artifacts/beta-polish-local/operation-role-presets-checks.txt).

### Guardian pickup pass

The baseline source placed the pickup QR control in Gate staff tools. Family
Departure supported a change request and status without a guardian QR action.
The local preview now exposes the credential only to the exact approved guardian
after the school marks today's plan ready.

Chrome at 390 × 844 submitted a synthetic request through Family Departure.
Authenticated staff HTTP calls approved it and marked it ready. The browser
confirmed that issuance was unavailable both before approval and after approval
while the plan was still planned. The first credential committed with a dropped
HTTP response. The guardian explicitly replaced it, saw and hid the QR, and Gate
rejected the replaced credential. Scanning the current code left the learner
checked in. A separate identity-attested exit consumed the credential and the
family plan displayed Completed. The evidence excludes raw QR values and
session secrets.
[Browser receipt](../artifacts/beta-polish-local/guardian-pickup-browser.json) ·
[Ready plan](../artifacts/beta-polish-local/guardian-pickup-ready.png) ·
[Completed plan](../artifacts/beta-polish-local/guardian-pickup-completed.png).

Three focused service tests and 16 existing Gate tests passed. An actual
PostgreSQL COW branch rejected the captured Live credential, expired a
branch-issued credential at virtual time, and recorded an exit with its
replacement while Live and a sibling retained their original states. The
backend and Expo type checks, backend compile, all 2,214 mobile tests, web,
iOS and Android exports, and Simulation conformance 515 passed.
[Integration and build evidence](../artifacts/beta-polish-local/guardian-pickup-checks.txt).

Native device camera and app lifecycle execution, production deployment, and
residential overnight/weekend leave, warden sign-off and overdue returns remain
unverified or outside this implementation.

### Residential outings

The baseline provided accommodation moves and same-day Departure plans, with
no residential outing request, return obligation or warden decision. In the
isolated Chrome preview at 390 × 844, a linked guardian submitted a fictional
overnight outing in Family Departure. The warden reviewed and approved the
exact request in Accommodation. Authenticated Departure calls prepared the
ordinary collection plan and marked it ready. The guardian displayed and hid
the QR. Gate HTTP calls verified identity, recorded the linked exit and
recorded a separate returning entry. The family view then showed Returned.
The persisted evidence omits QR credentials and session secrets.
[Browser receipt](../artifacts/beta-polish-local/residential-outings-browser.json) ·
[Family request](../artifacts/beta-polish-local/residential-outings-family-submitted.png) ·
[Warden review](../artifacts/beta-polish-local/residential-outings-warden-review.png) ·
[Returned](../artifacts/beta-polish-local/residential-outings-family-returned.png).

Integration checks use isolated PostgreSQL and verify that an accepted room
allocation without move-in is ineligible, mismatched scope and unauthorized
actors are refused, exact retries deduplicate, changed retries conflict and
revoked authority prevents approval. Gate checks reject a matching pickup
outside its window, correlate arrival and exit with the exact revision, and
preserve actual occupancy and movement evidence. The warden queue marks a
return overdue only while the learner is away. The existing pickup COW test
also passed after these changes. It verifies the existing credential isolation.
Backend type check and build, Expo type check, all 2,215 mobile tests, all three
Expo bundles and conformance revision 517 passed.
[Integration and build evidence](../artifacts/beta-polish-local/residential-outings-checks.txt).

The isolated Chrome preview found no bell alert before the deadline. An
explicit tick of the registered worker delivered one current alert each to the
coordinator and requesting guardian. Both opened the exact outing, and a
recorded Gate return removed the alerts from both bells. The repeated tick
made no duplicate. A real copy-on-write branch checked the exact deadline,
concurrent workers, unrelated-recipient denial, revocation, return cleanup
and retained receipt history. Live and the sibling did not receive the
branch alerts. Notice processing locks and rereads the active outing before
writing. The implementation follows the existing school event worker.
[Browser receipt](../artifacts/beta-polish-local/residential-return-notices-browser.json) ·
[Bell](../artifacts/beta-polish-local/residential-return-notice-bell.png) ·
[Coordinator destination](../artifacts/beta-polish-local/residential-return-notice-coordinator.png) ·
[Guardian destination](../artifacts/beta-polish-local/residential-return-notice-guardian.png) ·
[Integration and build evidence](../artifacts/beta-polish-local/residential-return-notices-checks.txt) ·
[PostgreSQL locking documentation](https://www.postgresql.org/docs/current/sql-select.html#SQL-FOR-UPDATE-SHARE).

The preview keeps background scheduling disabled. Production scheduler
timing, external push delivery and native device operation are unverified.
The later pickup handoff rerun reproduced a navigation failure before the
manifest repair. The authenticated Departure and pickup reads returned HTTP
200, but the Departure manager surface was missing and Chrome displayed
“This departure context is unavailable.” The manifest now uses the existing
Departure permission resolver. It exposes the manager surface without
requiring a separate assignment and removes it when the permission is absent.

Chrome then submitted the outing, approved it in Accommodation, opened its
exact Departure preparation, created the linked pickup without re-entering
the details, and completed the existing readiness checks. The guardian
opened the QR and the gate HTTP path recorded exit and return. Source tests
also cover linking a matching existing plan, refusing a conflicting one,
preventing ordinary pickup handover from bypassing Gate, retrying the exact
command and cancelling only a plan that originated from the outing.
[Browser receipt](../artifacts/beta-polish-local/residential-pickup-handoff-browser.json) ·
[Pickup review](../artifacts/beta-polish-local/residential-pickup-handoff-review.png) ·
[Return](../artifacts/beta-polish-local/residential-pickup-handoff-family-returned.png) ·
[Integration and build evidence](../artifacts/beta-polish-local/residential-pickup-handoff-checks.txt).

Native camera and device operation were outside this browser run.

#### Residential outing return correction

The existing Gate correction refused returns even when the original movement
was the latest effective entry. The isolated Chrome preview selected the
linked return, reviewed the effect on the outing and required a reason. The
server committed the correction and Chrome then lost the response. After
reload the exact command receipt restored the UI without another correction
POST. The family saw Away, the gate direction was Out, and the original entry
remained visible as Corrected. Gate later recorded a separate actual return.
[Browser receipt](../artifacts/beta-polish-local/residential-return-correction-browser.json) ·
[Review](../artifacts/beta-polish-local/residential-return-correction-review.png) ·
[Recovered result](../artifacts/beta-polish-local/residential-return-correction-recovered.png).

Live fixture tests reject missing or stale outing context and unrelated staff,
retain the original observation and prove exact replay. An isolated PostgreSQL
branch reopens the outing, delivers an overdue alert on the new revision to its
current coordinator, and records a later actual return. Live and the sibling
retain their original evidence and receive no branch notice. The ordinary gate
correction branch regression passed as well.
[Integration and build evidence](../artifacts/beta-polish-local/residential-return-correction-checks.txt).

## Beta acceptance

The Visit planner pass used two synthetic campuses with identical room and
building names and no published maps. Chrome at 390 px showed a conflict
for the North building caused by a scheduled activity in its room. The
South building stayed clear for that same visit window. The room-code search
selected the exact South room, retained the form, and displayed its full
location after confirmation. Service tests checked catalogue authority,
exact selection and branch-local captions. The compiled guest HTTP check
confirmed that manager-only location fields stay out of the shared view.
Native devices and rendered Simulation were unrun.
[Browser checks](../artifacts/beta-polish-local/visit-location-browser.json) ·
[Building conflict](../artifacts/beta-polish-local/visit-location-conflict.png) ·
[Confirmed destination](../artifacts/beta-polish-local/visit-location-confirmed.png) ·
[Check output](../artifacts/beta-polish-local/visit-location-checks.txt).

For the date-format pass, Chrome at 390 px checked Today, Calendar, Insights,
Administrative History and Governance against the shared day–short month–year
format. It checked the effective date against the confirmed Governance source
and typed a different minute into an Accommodation assignment draft. No stay
was submitted. The mounted picker tests preserve the original instant until
an explicit edit and retain the existing exact-time and daylight-saving
validation. Native hardware and rendered Simulation were unrun.
[Browser checks](../artifacts/beta-polish-local/date-presentation-browser.json) ·
[Governance effective date](../artifacts/beta-polish-local/date-presentation-governance.png) ·
[Accommodation time fields](../artifacts/beta-polish-local/date-presentation-accommodation.png) ·
[Check output](../artifacts/beta-polish-local/date-presentation-checks.txt).

The Dining serving-place check uses two synthetic branches with a Dining Hall
in each. Chrome at 390 px opened the focused chooser from the service form,
distinguished the rooms by their campus, path and code, narrowed the results by
code, then saved and reopened the exact selection. The form retained its name
and used the current authorized coordinator supplied by Dining options.
Compiled HTTP checked search, filtered exact lookup, role limits, retries and
the saved place on both the service and dated draft. An actual copy-on-write
world found its own room rename while source and sibling kept the original
name. There was no new migration. Native devices and rendered Simulation were
unrun.
[Browser checks](../artifacts/beta-polish-local/dining-campus-place-browser.json) ·
[Place choices](../artifacts/beta-polish-local/dining-campus-place-choices.png) ·
[Saved service](../artifacts/beta-polish-local/dining-campus-place-saved.png) ·
[Check output](../artifacts/beta-polish-local/dining-campus-place-checks.txt).

The Dining repeat check uses the isolated 8082 development app in Chrome at
390 px. Daily hid weekday controls, saved seven identical rules and reopened
in Daily. Switching the same draft to Weekly allowed one Saturday change.
The other six days kept their menus, and the draft reopened in Weekly.
Switching back to Daily copied the selected Saturday, and the exact review
control was required before publication. A fresh occurrence read returned
seven dates with the published menu. The backend contract and permissions
were unchanged. Compiled HTTP and existing Dining COW regressions also
passed. Native and rendered Simulation were outside this pass.
[Browser checks](../artifacts/beta-polish-local/dining-daily-browser.json) ·
[Daily editor](../artifacts/beta-polish-local/dining-daily-editor.png) ·
[Published menu](../artifacts/beta-polish-local/dining-daily-published.png) ·
[Check output](../artifacts/beta-polish-local/dining-daily-checks.txt).

The follow-up for legacy founders uses a synthetic account provisioned through
the ordinary sign-up route, then reproduces the two inactive account links
before applying the upgrade in the isolated database. It verifies the original
person is the single current acting identity, and preserves the detached
onboarding record. The compiled HTTP suite also checks that reviewed and
explicitly revoked identities remain unchanged, that the institution can open
the Attendance registers projection, and that the generated Main clock follows
the institution timezone while a separately configured branch keeps its clock.
The auth response's `work_profiles` field lists assigned staff authorization
roles. The canonical Work Profile is independently verified through setup and
People.

The isolated Chrome checks exercise a dropped older save, its encrypted archive,
release across reload, and a new committed save. The Governance journey verifies
the saved profile opens the Register without a discard prompt, then publishes and
acknowledges the same policy through the user library. The account-details
avatar, keyboard-search focus styling, setup readiness, Account access, and the
Back chain were verified in the same journey. A real synthetic repair assignment
appeared in the bell and opened its exact record, which produced a read receipt.
An unused inbox still presents an empty state. Shared Live was left alone.

The recovered browser account verified Virtual Campus edit entry, all six
operations areas, placement, organization, the academic catalogue, enrollment
commit, a grading-policy draft, a timetable draft with an activity, Attendance
Registers and Calendar publication/correction controls. The workflow recorded no
post-repair 403 or 409. [Founder receipt](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/legacy-founder-browser.json) ·
[Campus lock](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/legacy-campus-lock-browser.json) ·
[Resources lock](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/legacy-resources-lock-browser.json) ·
[Policies and setup](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/policies-setup-browser.json) ·
[Notification receipt](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/remaining-notifications-browser.txt).

The final focused run passed 60 backend checks, 9 identity and isolated
database-world checks, 2,135 mobile tests, type checks and the backend build
with Simulation conformance revision 341. The Native renderer and hardware
were outside this run. [Backend tests](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/legacy-recovery-backend.txt) ·
[Simulation tests](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/legacy-recovery-simulation.txt) ·
[Mobile tests](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/legacy-recovery-mobile.txt) ·
[Build](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/legacy-recovery-build.txt).


Use only the isolated Expo preview on port 8082 and its synthetic PostgreSQL
fixture. The December 13 browser run registered an unverified account, reached
four starter paths, provisioned a campus, and opened its permitted workspaces.
The initial run excluded Fees and Calendar. More found Repairs. Ten parked deep links
landed on the beta fallback. The fresh Insights view explained the missing
academic term and opened Academic setup. The same run confirmed that login
omits public demo promotion, ordinary Profile sends no demo-profile request,
the first-campus form defaults to Main, and Add people has one heading.
Mobile type checking, 2,122 mobile tests and the conformance lock at revision
320 passed. Workspace display filtering does not grant
capabilities or change data-plane isolation.

Chrome verified a campus selected in Activity Planning carried to Recurring
class timetable, filtered Teaching time targets and Daily Plan, and survived a
reload. Declining a campus switch preserved an unsaved period. Proceeding
cleared the class and showed the other branch's choices. Preparing an initial
draft under the default term stayed in its exact class editor. Daily Plan
retained a linked class outside the selected filter and All campuses restored
both choices. Eleven backend checks covered dated placements and existing
guards, and five selected-world checks included a branch-only move. The source
and sibling kept their original placement. Type checks, 2,165 mobile tests,
the isolated build and conformance revision 382 passed. Native devices and
the rendered Simulation UI were outside this run.
[Browser receipt](../artifacts/beta-polish-local/academic-timetable-campus-browser.json) ·
[Daily Plan screenshot](../artifacts/beta-polish-local/academic-timetable-campus-daily.png) ·
[Backend checks](../artifacts/beta-polish-local/academic-timetable-campus-http.txt) ·
[Selected-world checks](../artifacts/beta-polish-local/academic-timetable-campus-world.txt).

Chrome at 390 px verified the reader filters with separate synthetic teacher,
learner and guardian accounts. The room-linked period followed its room campus,
the roomless period followed its class placement, and an unrelated campus was
absent from the choices. Teacher month and year totals followed the selected
campus. The relationship view retained the filter after reload and could still
open the exact authorized period outside it. Twelve focused backend checks
passed, including denial of an unrelated child's timetable and exclusion of an
unpublished room change. The copy-on-write case exercised branch-only campus
labels and preserved Live and sibling labels. Mobile and backend type checks,
2,166 mobile tests, the isolated backend build and Simulation conformance
revision 385 passed. The older seeded Day Plans suite could not initialize in
this fixture. Native devices and rendered Simulation were outside this run.
[Browser receipt](../artifacts/beta-polish-local/reader-timetable-campus-browser.json) ·
[Linked period screenshot](../artifacts/beta-polish-local/reader-timetable-campus-exact-period.png) ·
[Backend checks](../artifacts/beta-polish-local/reader-timetable-campus-http.txt) ·
[Selected-world checks](../artifacts/beta-polish-local/reader-timetable-campus-world.txt).

The December 14 Organization check ran in Chrome at 390 px on the isolated
preview. Discarding an edited child left its parent intact. A different child
was staged, saved with HTTP 200 and retained the exact parent after reload.
Thirteen isolated backend checks passed, including a new link to staff still
in onboarding. The editor changes use the existing selected-world read and save
paths. Native interaction and a rendered Simulation check were outside this run.
[Browser receipt](../artifacts/beta-polish-local/organization-child-browser.json) ·
[Child editor](../artifacts/beta-polish-local/organization-child-draft.png) ·
[Saved outline](../artifacts/beta-polish-local/organization-child-saved.png) ·
[Backend tests](../artifacts/beta-polish-local/organization-child-backend.txt).

On isolated 8082, Chrome exercised the shared department picker in Staff
onboarding and Add work profile. The picker showed the parent path and excluded
team nodes. A concurrent Organization rename returned HTTP 422 and kept the
intake draft. Choosing the new label succeeded with HTTP 201 in both forms.
Thirteen backend checks covered stale and foreign selections, exact replay after
a rename, and a branch-only department whose label was used for branch intake
while the source and sibling retained their original values. Mobile type
checking, 2,162 mobile tests, the isolated backend build and Simulation
conformance revision 377 passed. Native and rendered Simulation checks were
outside this run.
[Browser receipt](../artifacts/beta-polish-local/work-department-browser.json) ·
[Picker screenshot](../artifacts/beta-polish-local/work-department-picker.png) ·
[Backend and world checks](../artifacts/beta-polish-local/work-department-world.txt).

Chrome at 390 px distinguished two Library departments under identically named
Operations teams. Moving the selected department before saving returned 422
and kept the entered staff details. Reselecting the updated path saved through
both Staff onboarding and Add work profile. The 14 attachment checks covered
exact replay, stale paths and selected-world intake. Thirteen Organization
checks and 2,196 mobile tests passed, along with typechecks, web export,
backend build and conformance revision 474. Native devices were unrun.
[Browser receipt](../artifacts/beta-polish-local/work-department-path-browser.json) ·
[Picker screenshot](../artifacts/beta-polish-local/work-department-path-picker.png).

Date display was verified in the isolated Chrome preview at 390 px with
Pacific/Honolulu as the device zone and UTC as the institution zone. Today and
Calendar showed the same day heading. Calendar retained the all-day entry's civil
date. Insights, Administrative history and Governance history used the
institution clock. Seven compiled HTTP and backend authority checks and 13
attachment/world checks passed. The world check read a different branch
Governance time zone and confirmed the source and sibling were unchanged.
Mobile and backend type checks, 2,163 mobile tests, the backend build and
conformance revision 378 passed. Native and rendered Simulation checks were
outside this run.
[Browser receipt](../artifacts/beta-polish-local/workspace-dates-browser.json) ·
[Governance screenshot](../artifacts/beta-polish-local/workspace-dates-governance.png) ·
[Backend checks](../artifacts/beta-polish-local/workspace-dates-backend.txt) ·
[Selected-world checks](../artifacts/beta-polish-local/workspace-dates-world.txt).

| Requirement | Current acceptance |
| --- | --- |
| Calendar follow-up | Reopened Calendar in the isolated beta. A fresh administrator published a synthetic important date (201), returned to Calendar with the item visible, then opened a populated dialog with correction and cancellation controls. Calendar Back and Escape returned to the list; the assessment feed made no failed requests in this journey. The Assistant navigation catalogue returns the ordinary authorized Calendar URL and excludes editor URLs. This was verified by catalogue tests; the parked Assistant UI was outside the Chrome check. [Browser receipt](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/calendar-browser.json) · [Calendar dialog](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/calendar-entry.png). |
| Academic and profile follow-up | Isolated Chrome verified honorific-free Profile initials, Profile Back to More, labeled campus selects and the first-campus Main default. A refused class save stayed in its editor, and Subjects opened without that error. The subject editor displayed human labels, a preview and swatches. Schedule integration copied a historical en-dash cohort using its normalized selector, and the mobile regression verified one option per normalized year. [Browser receipt](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/identity-academic-browser.json) · [Subject editor](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/subject-appearance.png). |
| Starter handoff follow-up | Chrome submitted all 12 exposed starter activities through the existing workspace. Every goals PUT returned 200. Six opened their workspace directly, and six showed their setup steps. No retained bridge loader remained. Fees and the disabled sample campus stayed parked. [Browser receipt](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/all-starters-browser.json). |
| Governance, Connections and appearance follow-up | Isolated Chrome saved a fresh School profile, reviewed and published an attendance policy, rendered readable history and verified 13 applicable, one published and zero in review. It downloaded the synthetic published date from Connected apps, where unsupported subscription and scope controls were absent. The compiled HTTP tests also verified the in-review count, a country mismatch, the administrator and learner timetable export, and exclusion of another teacher’s slot. Existing principal subscription links keep their narrower timetable scope. Chrome separately verified the rules refresh message, dark Appearance selection and rounded More search focus. [Browser receipt](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/governance-and-export-browser.json). |
| People review discard follow-up | After an interrupted commit and a browser reload, the lower Discard review and edit details action returned HTTP 200, preserved the reviewed input in the reopened form, and allowed editing. The discarded review rejected a stale commit with 409. A separate Work Profile save closed its editor, rendered one summary label and let the user switch to Connections, Groups and back to Overview. [Discard browser receipt](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/people-discard-edit-browser.json) · [Tabs browser receipt](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/slice-8-people-browser-final.txt). |
| Fresh founder follow-up | Chrome provisioned a synthetic administrator and saved Dr. Meera Nair in Profile. The People API returned one active canonical row, Campus setup returned one named work profile, and Care ownership and audit used the same name. Whole Campus, Virtual Campus and all six operations areas opened. Place and academic catalogue creates returned 201, and Organization, annual preparation and staff placement saved. The run recorded zero 403 or 409 responses. [Browser receipt](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/founder-and-academic-browser.json). |
| Calendar revisions follow-up | Chrome published, corrected and cancelled a synthetic date through the populated detail dialog. All three writes returned 201. Cancellation displayed its reason with the published record retained, and the assessment feed had zero failed responses. The current Assistant destination was also checked in the backend catalogue and mounted Assistant tests. The parked Assistant entry was outside the real browser journey. [Browser receipt](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/calendar-revisions-browser.json). |
| Campus and Resources retained saves | Isolated Chrome dropped a Campus save before dispatch, reloaded, discarded it with a 200 response and confirmed a stale retry returned 409. A separate save committed before its response was lost. Discard reconciled it as committed and the UI refreshed the saved campus. Chrome verified that a discarded Resource item request unlocked the form, preserved its draft, refused reuse of the old key and allowed a new item save. The compiled HTTP suite also exercised simultaneous save/discard, wrong-role refusal, and committed and discarded loan commands. Older unkeyed setup requests can release their local lock after a fresh read and secure archival. This preserves the unresolved outcome and does not certify deletion or cancellation on the server. [Browser receipt](/Users/abhishekyadav/Documents/thatcampus%20workspace/output/beta-follow-up/campus-resources-discard-browser.json). |
| Parked modules and More search | Browser and focused workspace-policy tests. Existing Simulation sessions retain their recovery entry. |
| Optional verification and starter paths | Chrome verified four starter paths and completed provisioning with an unverified account. A second fresh account selected Set up the whole campus, completed provisioning, reached the guide and opened Areas while still unverified. Both paths used the same nonblocking email rule. |
| New-campus smaller fixes | Browser verified Main, the single Add people heading and no demo-profile request. Chrome also verified Campus setup controls at 464 px, the exact Resource item Issue action, and text-row activation of its review switch with no nested buttons. |
| Academic year and identity | Isolated compiled HTTP verified the founder’s Work Profile, Reports draft creation, year normalization, term activation, both enrollment paths and Attendance patterns. Chrome verified the report policy error beside its action and successful retry. A real Account Details save showed the same name in People, the repair detail and Care. The unnamed Care owner displayed a role label. Compiled HTTP confirmed the named repair history and Care activity audit. Attendance history regressions passed in the ordinary app database; two selected-world checks were skipped. |
| Review and navigation | Chrome verified Work Profile completion, lost-request enrollment discard from a different People screen, both tab resets and the owning Back targets. Compiled HTTP verified serialized discard versus enrollment commit and refusal of discarded placement changes. The school-closure submit cleared the dock in Chrome. A mounted test verified the measured inset on iOS forms. Native device navigation remains open. |
| Single-reviewer assessment pilot | Chrome at 390 px registered a solo admin, enabled the pilot, reviewed and saved a class quiz, opened its exact saved record and reached the staff invitation form without sending anything. Isolated compiled HTTP verified audit-note enforcement, publication, receipt replay, loss of self-review eligibility when a second staff member gains access, and approval by the newly assigned reviewer. The focused backend run passed 20 tests, the mobile suite passed 2,127, and the conformance lock passed at revision 328. Evidence is in the local beta-acceptance folder under `slice-5-pilot-*`. Pilot exam-day, course pilot and native renderer acceptance remain open. |
| Operational workflows | Chrome verified the repair settings return, inline visit-place creation and confirmation, the host choices, Accommodation review prerequisites and read continuity, Dining date loading and time zones, and teacher labels. |
| Recurring timetable | Chrome at 390 px prepared a term and class, opened the recurring weekly grid, added periods on two days, rejected a duplicate slot, edited the exact Tuesday cell and published. An independent API read matched the two published periods. The focused regression passed 59 backend checks and 2,127 mobile tests. Evidence is in `slice-7-*`; native grid interaction remains open. |
| Operational notifications | Chrome at 390 px opened the exact repair, activated work assignment, accepted stay, recorded move-in, and protected-care case from the bell; each recorded a read receipt. The protected-care check delivered one synthetic event through the typed worker, verified acknowledgement against the exact case revision, and checked the bell for private narrative. Seventeen isolated backend tests also covered delivery, visibility and revocation. World tests verified repair and accommodation notices stayed in their selected branch. See `slice-6-*` and `slice-8-notification-links-browser.txt`. Native checks remain open. |
| Copy and labels | Chrome confirmed Learning groups in Messages, readable placeholders for automatic place codes and equipment tags, and unchanged stored identifiers after renaming both records. Manual asset tags stayed visible. Chrome verified the singular group, member and term labels, readable academic field names, and US spelling in Institution setup. The shared label regression covers the other requested singular forms. See `slice-7-display-names-browser.txt` and `slice-8-copy-browser.txt`. |

The issue-list closeout refreshed the isolated development app on port 8082.
Compiled backend suites passed 115 checks across academic setup, schedule,
assessment pilot, operations, Calendar export, Governance and retained saves.
All 2,134 mobile tests and mobile/backend type checking passed. The backend build
and Simulation conformance revision 337 passed. Browser runs additionally confirmed
the guided Insights prerequisite and Setup link, the Main default with only a
Branch on record, short generated references without rekeying saved records,
inline Reports errors and retry, and the repair settings receipt. Shared Live,
physical devices and the native renderer were outside this verification.

The isolated beta closeout reran the entry and People journeys against the
port 8082 preview. The focused backend suites passed 118 checks across
academics, operations, assessments and notifications, with Accommodation
included in two runs. All 2,127 mobile tests passed. Native tab reselect and
dock geometry also passed their component checks. No native renderer was run
because this Mac has command-line tools without Xcode Simulator. The captured
web journeys, test logs and conformance result are in the local `slice-8-*`
artifacts. Shared services were outside this check.

The second December 13 run passed 59 backend checks across compiled academic
HTTP, schedule planning and workspace discovery. Chrome at 390 px submitted the
academic-year review with an en dash, opened the exact saved term without a
leave prompt, and reached the recurring class timetable screen. The fresh
campus had no class in that term, so the browser check ends at class selection.
The schedule integration tests cover populated patterns and publication.
Migration 297 was applied to the isolated database. Its backfill targets the
original active founder identity and leaves existing Work Profiles alone.
Fresh feedback verification on the same preview covered the toolbar and Profile
entry points, a lost-response retry, private Company access and one stored
multiline message. The preview uses Metro Fast Refresh and a loopback-only
test API. The shared environment and native devices were outside this pass.

The third December 13 pass used Chrome plus the compiled server in the same
isolated preview. After a simulated enrollment connection failure, a browser
reload preserved the request. Discard from the directory retired that exact
review, blocked stale confirmation and re-enabled Add people. If commit wins
the database row lock, discard returns the committed outcome and the client
keeps the reconciliation record. Work Profile save removed the edit parameter
and showed one profile label. More and Areas returned to their roots, and
Academic structure and Responsibilities returned to their declared parents.
The repair setup run wrote a synthetic contact through the existing command
and receipt path. The mobile suite passed 2,124 tests, the focused backend
suites passed 59, and both type checks and conformance revision 324 passed.
Native and hosted acceptance remain pending.

The fourth December 13 pass confirmed the empty-campus visit journey with a
real canonical place and synthetic visit record. It also verified a single
named no-host choice, deliberate Accommodation access selection and a
room-options read that finished across leaving and reopening Room types.
Dining By date rendered through a delayed workspace read and showed the same
time zone as menu planning and serving details. An unnamed teacher saw their
own email in the private chooser. The published card used a role label.
The Resource item test reached the issue form and checked its switch hit area
before submission. No loan was issued in the browser test. The mobile suite
passed 2,127 tests, and 22 isolated backend checks passed across Dining,
Accommodation, Gate and teaching feedback. The conformance lock passed at
revision 326. Browser measurements and mounted form checks leave native
hardware acceptance open.

## Verification workflow

Choose the smallest owning test selection first; use wider regression for shared
contracts, identity/authority, schema, routing, transport or release changes.
Current commands and isolation requirements are maintained in the
[backend guide](../backend/README.md) and [universal app guide](../mobile/README.md).
The frozen [old web package](../frontend/package.json) is a migration comparison
source, not another feature/fix target. From the relevant active package:

| Purpose | Command / boundary |
| --- | --- |
| Routine owning logic feedback | Focused backend tests or `npm --prefix mobile test`; source checks are not release acceptance. |
| Types | `npm run typecheck` in `backend/` or `mobile/`. |
| Universal active-route review | From `mobile/`: `node scripts/active-parity.mjs --check` and `node --test scripts/active-parity.test.mjs`. An in-sync inventory is not functional parity. |
| Existing web retirement | From `mobile/`: `node scripts/active-parity.mjs --retirement` (add `--json` for exact blocking paths). Required platform proof uses browser/simulator/emulator evidence; physical hardware is not a retirement prerequisite. Missing active capability, Simulation/recovery/visual evidence and owner review remain explicit. |
| Universal frontend owning behavior | From `mobile/`: `node node_modules/tsx/dist/cli.mjs --test test/name.test.ts`; select the actual owning test. |
| Backend owning behavior | `npm test -- test/name.test.ts`; requires the explicit disposable target for native/API cases and builds the backend first. |
| Full regression | `npm test`; backend full/default remains serial with per-file isolation. Prepare a fresh disposable target as CI does; do not reuse an already-populated full-run database as clean-room acceptance. |
| Simulation source audit | `npm run simulation:conformance:audit` from `backend/`; inspect both safety and capability-evidence gaps. Regenerating its lock is not a substitute for testing changed behavior. |
| Database catalogue review | `npm run db:audit` from `backend/`, with the explicitly reviewed database selection; metadata only, not workload performance or permission to drop indexes. |
| Floor-plan joined lifecycle | `node scripts/test-floor-plan-onboarding.mjs` from the root; creates two exact owned disposable PostgreSQL 17 databases, runs native/COW checks without building normal `dist`, and cleans only its own zero-client stores. Read the runner before use. |

Backend native tests require `TEST_DATABASE_ISOLATED=true` and the same explicit
disposable loopback target in `DATABASE_URL`, `MIGRATION_DATABASE_URL` and
`EVENT_DATABASE_URL`. Real COW/product suites additionally need their own distinct
safe source/target variables and opt-in flag documented in the backend guide.
Never infer targets from ambient `.env`, seed Live, enable outbound providers, or
reuse the retained product Simulation database as a test store. Use the existing
PostgreSQL 17 server rather than creating another server. Do not force disconnects
to clean a fixture; retain and report a still-connected exact owned target.

`npm test` and normal backend builds emit `backend/dist`. If a managed preview
watches that tree, use a separately reviewed output/staging process; a test/build
must not silently restart or replace the preview. Preserve current environment,
data and retained worlds during controlled activation. Git-dependent checks remain
deferred while repository metadata points into the protected Omnischool folder.

For affected UI, inspect actual loading, empty, error, pending and recovery states;
320/390px phone and suitable tablet/desktop layouts; Light/Dark and blue/amber;
readable complete dates, focused fields, keyboard/action visibility, overflow and
44px targets. Browser emulation is not physical Safari, keyboard, screen-reader,
Dynamic Type or native permission acceptance. Restore temporary appearance,
viewport, session/world selection and owned fixture processes after the check.

<a id="operations"></a>
<a id="facilities"></a>
<a id="people"></a>
<a id="care"></a>
<a id="brand"></a>
<a id="ui"></a>

## Evidence index

These are retained artifact locations, not claims that every old report passes on
current source. Refer to the exact receipt inside each folder before reusing it.
Raw historical QA also recorded intermediate failures and superseded UI; those
must not be promoted into current instructions.

| Concern | Inspectable evidence and bounded meaning |
| --- | --- |
| System audit and remediation | [system-audit-20261024](../artifacts/system-audit-20261024/), [feature-audit-20261027](../artifacts/feature-audit-20261027/). Original findings are historical; later messaging, academic and continuity closures below do not close every finding. |
| Messaging integrity | [messaging-integrity-20261027](../artifacts/messaging-integrity-20261027/): scoped access/policy/history/replay repairs. |
| Academic evidence and reports | [academic-integrity-20261027](../artifacts/academic-integrity-20261027/): dated roster/publication, exact result scope, remarks concurrency, file availability and actual branch-only remark. |
| Care, Resources and Dining continuity | [continuity-recovery-20261027](../artifacts/continuity-recovery-20261027/), [operational-continuity-20261027](../artifacts/operational-continuity-20261027/): C13–C17 closures; these are not all-campus workflow acceptance. |
| Database ownership and faster feedback | [database-cleanup-20261024](../artifacts/database-cleanup-20261024/), [test-optimization-20261024](../artifacts/test-optimization-20261024/): historical upgrade/provenance/catalogue and test-lane/reduction receipts; old table/test totals are not current inventory. |
| Canonical People and first use | [unified-people-ui-20261020](../artifacts/unified-people-ui-20261020/), [attendance-first-ui-20261020](../artifacts/attendance-first-ui-20261020/), [whole-campus-onboarding-20261026](../artifacts/whole-campus-onboarding-20261026/). Older adapter gaps require present-code review before declaring closure. |
| Fees | [fees-first-ui-20261023](../artifacts/fees-first-ui-20261023/), [fee-batches-ui-20261023](../artifacts/fee-batches-ui-20261023/), [fee-corrections-ui-20261023](../artifacts/fee-corrections-ui-20261023/), [finance-ui-refinement-20261024](../artifacts/finance-ui-refinement-20261024/): scope, collections, correction/history and compact UI. The swipe experiment was subsequently removed; it is not a retained interaction pattern. |
| Borrowing and exact-copy quantity | [resource-loans-20261024](../artifacts/resource-loans-20261024/): issue, partial return, correction, questions and quantity 1–100 creates independent tagged copies; source/COW/HTTP results are distinct from physical handover. |
| Accommodation | [accommodation-refinement-20261025](../artifacts/accommodation-refinement-20261025/) and [room-model browser image](/Users/abhishekyadav/.codex/visualizations/2026/10/18/01a15018-0971-7ba1-a7b6-273477532500/accommodation-room-model-mobile-2026-10-24.png): dedicated rooms/places, explicit allocation versus offer, moves, access custody and compact continuation. A planned end is not an automatically due move-out task. |
| Dining | [Live service image](/Users/abhishekyadav/.codex/visualizations/2026/10/18/01a15018-0971-7ba1-a7b6-273477532500/dining-service-mobile-2026-10-25.jpg) and [isolated service image](/Users/abhishekyadav/.codex/visualizations/2026/10/18/01a15018-0971-7ba1-a7b6-273477532500/dining-simulation-mobile-2026-10-25.jpg): dated/weekly menus, exceptions, explicit serving totals/correction and responsible shortage work. Source-owned services/counts do not establish individual entitlement, food safety or billing. |
| Visits and shared questions | [visitor-joining-20261026](../artifacts/visitor-joining-20261026/), [visitor-arrangements-20261026](../artifacts/visitor-arrangements-20261026/), [visit-guest-20261026](../artifacts/visit-guest-20261026/). Arrangements, mailbox proof, private sharing/question response and optional boundary observations remain separate. |
| External repair work | [external-work-20261026](../artifacts/external-work-20261026/): exact dated job grant, joining/acceptance, progress, campus verification and isolated evidence; not general contractor procurement/access authority. |
| Teaching | [teaching-sessions-20261024](../artifacts/teaching-sessions-20261024/): dated preparation, materials, reported coverage and owning learning links. |
| Campus map, interiors and life | [virtual-campus-20261025](../artifacts/virtual-campus-20261025/), [campus-map-workspace-20261027](../artifacts/campus-map-workspace-20261027/), [campus-map-motion-20261027](../artifacts/campus-map-motion-20261027/), [building-explorer-20261027](../artifacts/building-explorer-20261027/), [aaranya-building-interiors-20261027](../artifacts/aaranya-building-interiors-20261027/), [campus-life-20261027](../artifacts/campus-life-20261027/). Planned people, scan observations, source geometry and illustrative motion are different evidence. |
| Reviewed floor-plan onboarding | [floor-plan-onboarding-20261028](../artifacts/floor-plan-onboarding-20261028/), [floor-plan-activation198-20261028](../artifacts/floor-plan-activation198-20261028/). Release 198 / schema 277 native/COW plus actual provider/browser workflow; image inference is reviewed drafting, not a survey. |
| Annual Calendar and Aaranya | [aaranya-calendar-year-20261028](../artifacts/aaranya-calendar-year-20261028/), [aaranya-leave-20261026](../artifacts/aaranya-leave-20261026/), [iiita-operational-20261025](../artifacts/iiita-operational-20261025/), [iiita-campus-20261025](../artifacts/iiita-campus-20261025/). Fictional operations use source-qualified research; see the tour below. |
| Assistant and shared appearance | [app-theme-20261020](../artifacts/app-theme-20261020/), [assistant-brand-20261027](../artifacts/assistant-brand-20261027/), [radius-consistency-20261027](../artifacts/radius-consistency-20261027/), [native-activation189-20261028](../artifacts/native-activation189-20261028/). Original Assistant artwork is preserved. Historical Vertex/Gemini provider readiness is not a permanent credential/availability guarantee. |
| Latest public Simulation recovery | [simulation-phone-recovery-20261028](../artifacts/simulation-phone-recovery-20261028/); current summarized acceptance is below. The older capacity/entry/removal folders retain prior scope, not a second current manager. |
| Native application | [native-app-20261027](../artifacts/native-app-20261027/), [native-ui-alignment-20261027](../artifacts/native-ui-alignment-20261027/), [native-brand-20261027](../artifacts/native-brand-20261027/), [native-loading-20261027](../artifacts/native-loading-20261027/), [native-campus-layout-20261028](../artifacts/native-campus-layout-20261028/), [native-insights-20261028](../artifacts/native-insights-20261028/). Use the current [native parity map](../mobile/PARITY.md), not an old export's success, to decide what is supported. |

## Simulation

Latest normal Mac activation: **release209/schema280**, fingerprint
`sha256:9d26530bb392241b87758aa195c387216b2ac8bf79277f58d18e81e66b2d2e9e`. The
[reviewed stage](../artifacts/native-web-ui-20261029/profile-polish/visit-campus209-reviewed-stage.json),
[before](../artifacts/native-web-ui-20261029/profile-polish/visit-campus209-before.json),
[after](../artifacts/native-web-ui-20261029/profile-polish/visit-campus209-after.json),
[activation verification](../artifacts/native-web-ui-20261029/profile-polish/visit-campus209-activation-verification.json)
and [supervisor proof](../artifacts/native-web-ui-20261029/profile-polish/visit-campus209-supervisor.json)
confirm the source-only209 correction with no additional migration. The
[208 schema activation](../artifacts/native-web-ui-20261029/profile-polish/visit-campus208-activation-verification.json)
retains the exact279/280 migration proof. Checksums through278 and normalized
retained domain rows, both protected worlds and configuration/public origin
remain unchanged, with one ready normal API listener. The normalization only removes the new null destination
column when comparing pre-existing rows. No history/data/world restore or provider
activation occurred. Prior205/208 binaries and private database backups remain.208 contains the
reproduced metadata defect and should not be restored for ordinary campus writes.
The final 27-test receipt verifies that campus model metadata/kind/labels/revisions
are preserved. Original205 has
an explicit limit: once a whole-campus visit is saved, preserve current data and
repair forward instead of running the place-only205 reader. Rollback was not
exercised and whole-app retirement is not accepted by this activation.

The [stable-source database receipt](../artifacts/native-web-ui-20261029/profile-polish/visit-campus/20261030_84717977/runner.json)
binds 27 passing real PostgreSQL/COW checks, including a room-to-entire-campus
branch change, exact replay/history, unchanged Live/sibling records and minimized
organiser/public/participant views. Both exact disposable databases were dropped
with zero clients; no forced disconnect or retained-world operation was used.
[193 shared frontend checks](../artifacts/native-web-ui-20261029/profile-polish/visit-management-tests.log),
[24 private-account checks](../artifacts/native-web-ui-20261029/profile-polish/profile207-isolated-tests.log),
[mobile types](../artifacts/native-web-ui-20261029/profile-polish/visit-management-typecheck.log),
[backend types](../artifacts/native-web-ui-20261029/profile-polish/visit-campus209-backend-typecheck.log)
and [conformance209](../artifacts/native-web-ui-20261029/profile-polish/visit-campus209-conformance.log)
pass within those exact scopes. Fresh209 captures are required for the destination
schema; protected older captures are unchanged, not relabelled compatible.
The earlier [205 source freeze](../artifacts/native-web-ui-20261029/visit-onboarding-backend/source-freeze.json)
remains evidence for that earlier visitor-registration scope. Public account
ceremonies stay Live-only; the SMS adapter is disconnected, email remains disabled
and `coverage_complete` remains false. Deferred platform, rendered recovery and
full workflow checks remain open.

Migrated TypeScript implementations in `packages/contracts/src` now enter the
semantic conformance seal; changing an implementation invalidates it, while
comments and test-only files do not. The
[combined conformance/domain tests](../artifacts/native-web-ui-20261029/migration203-combined-tests.log)
pass100/100 for203. The204 [temporal batch source/PG receipt](../artifacts/native-web-ui-20261029/temporal-batch-20261029_d9380d89/source-review.json) adds110 focused tests and 12 actual PostgreSQL checks, including COW history/namespace isolation and434→8 acquisitions for217 input positions. These are not217 distinct real campus rooms or an end-to-end latency benchmark. The204 [conformance tests](../artifacts/native-web-ui-20261029/migration204-conformance-tests.log) pass6/6, with its [updated seal](../artifacts/native-web-ui-20261029/migration204-conformance-seal.log)
and [verification](../artifacts/native-web-ui-20261029/migration204-conformance-check.log)
matching the 204 fingerprint at that checkpoint. These earlier temporal proofs remain
bounded to their original scope. No external email, Google or payment configuration
was enabled by the 205 activation.
Google's native configuration endpoint returns200 with availability disabled;
actual Google client/origin credentials were not configured. The
[MFA lock proof](../artifacts/native-web-ui-20261029/native-google-locks-verified-20261029_ca60a802/source-review.json)
includes195 Auth checks and five actual PostgreSQL 17 concurrency schedules after
the old source reproduced40P01. The finalizer's account NO KEY UPDATE lock retains
MFA serialization while permitting foreign-key KEY SHARE. Its controlled-driver
tests separately cover account/membership refusal and rollback; the native PG
receipt does not prove every such concurrent schedule.

[Assistant transport](../artifacts/native-web-ui-20261029/assistant-native-transport-source-review.json)
passes112 guarded HTTP/source checks. The original verified native Bearer remains
inside fixed in-process owning HTTP requests, rechecks normal session/domain
guards, and refuses changed actor/campus/world context; browser signed CSRF and
channel delegation remain distinct. The
[CampusView admission receipt](../artifacts/native-web-ui-20261029/campus-admission-20261029_ccd95c4a/source-review.json)
passes49 source plus seven actual PostgreSQL checks, preserving all ordered places
under a shared two-read budget. Release204 replaces per-place temporal SQL with bounded64-subject batches through the same owner, preserving input order, both clocks and selected-world routing. Pool sizes and native deadlines are unchanged.
[Assigned Insights](../artifacts/native-web-ui-20261029/analytics-eligibility-20261029_02823125/source-review.json)
retains exact dated class/assessment authority rather than administrator bypass.
The [actual iPhone Assistant receipt](../artifacts/native-web-ui-20261029/migration203-iphone-assistant-runtime.json) records one completed Vertex read-only question, one owning Assessment tool, rendered evidence/source navigation and labelled return to the retained answer. Consequential action and interruption/relaunch acceptance remain open. These bounded checks do not establish whole-domain parity.
The [actual release203 native-Bearer HTTP receipt](../artifacts/native-web-ui-20261029/release203-native-api-20261029112949-46855d.json)
passes34 checks across Live and one fresh isolated draft, including Director
assigned Insights, concurrent CampusView/mine/operations, an exact synthetic
Facilities report/replay, correlated outcome/map signal and unchanged Live.
The exact owned draft was fenced-removed and both separate test sessions revoked.
Its diagnostic request bound was45seconds: cold Simulation admin/operations reads
took34.56/31.89seconds, exceeding the app's30second deadline. This remains a native
loading failure despite backend200 responses. The activated204 repair passes the
[strict native30second acceptance](../artifacts/native-web-ui-20261029/release204-native-api-20261029115716-162065.json):38/38 checks, with first cold selected-Simulation mine/admin/operations reads at4.10/11.22/11.23seconds, versus Live0.26/0.05/0.57seconds. All217 spaces and 269 mapped assets match, including exact metadata/publication. One exact synthetic Facilities report/replay produces its correlated outcome/map degradation while Live is unchanged; the owned draft was guarded-stopped/fenced-removed and its separate session revoked. These are actual native-Bearer HTTP checks, not rendered all-device acceptance. Pool or app deadlines were not widened.
The broader runtime isolation acceptance described below remains release199 evidence.

The unified Saved list is owner-paged; Compare runs deliberately enables selection.
Removed worlds live only in Run history and consume no saved-world slot. Discard
draft names the run and performs a revision/authority-guarded Stop followed by
native fenced cleanup. Unknown Stop outcomes reconcile the exact run before any
further action; this is not an atomic-delete promise. Active, pinned, leased or
selected worlds cannot bypass native cleanup protection. Retained history is not
recoverable isolated state and must not be presented as a remaining saved world.

Actual public HTTPS checks started an ordinary baseline, opened amber app screens,
advanced virtual time, paused, resumed, stopped and returned to Live. A separate
owned real COW draft passed conditional Stop, cleanup and accepted replay while
other runs stayed unchanged. Three owned test worlds were permanently removed;
existing authored drafts and their history were preserved. The browser's draft
confirmation/Cancel was inspected separately rather than deleting a user's draft.

Inspect `final-state199.json`, `actual-cow-draft-discard199.json`,
`combined-source199.json`, `05-release199-running-phone.png`,
`06-release199-today-phone.png` and `07-release199-saved-phone.png` under the
[recovery artifacts](../artifacts/simulation-phone-recovery-20261028/).
The managed launcher's PostgreSQL 17 tool path, snapshot preflight,
checkpoint-boundary controls and bounded Work readers address the observed start,
busy-control and connection-pool failures. **Cold large-world first opens still
took 14–38 seconds** in this bounded review. Safety readiness does not imply complete
capability coverage or uniformly fast first-open performance.

For a phone report, verify the current public URL reaches the managed React Native Web host
and API, then check `/readyz` and `/releasez`; HTTP 200 for login alone proves little.
Confirm the actual run's status, snapshot/capture outcome and saved-world quota.
Do not raise quotas, remove authored drafts, clear worker leases or fall back to
Live to disguise an unavailable world. `pg_dump` must be executable by the managed
service and compatible with PostgreSQL 17; a test-shell PATH is not launcher proof.
Use a clearly named owned disposable run for start/control testing and return its
session to Live before guarded terminal-world cleanup.

<a id="native"></a>

## Core functionality audit

The [8 November audit](../artifacts/core-functionality-audit/review.json) is a
bounded source/contracts, pure/local-test and authenticated cloud-read review at
release `3b88a167ac475c44b9b8e93f804f6ab2cb1622c8`. It is not all-workflow acceptance.
[Domain findings](../artifacts/core-functionality-audit/domain-journeys.json),
[mobile recovery/history findings](../artifacts/core-functionality-audit/mobile-functional-audit.json)
and [DT/operations findings](../artifacts/core-functionality-audit/dt-operations-audit.json)
record exact source lines, test references and known limits. Current priorities and
finished-outcome criteria belong to the [delivery plan](blueprint/IMPLEMENTATION_PLAN.md#core-functionality-closure).

Fresh checks pass: 48 local recovery cases, 36 grading/offering contract cases and
18 mocked coordination boundaries; 102 total, zero failed/skipped. No real PG
integration suites were rerun. Existing real COW test sources were inspected but
are not counted as fresh passes. The mobile inventory still reports 129 routes,
29 implemented-unverified groups/80 capabilities, with **53** exact source-review
findings. These are dependency/fingerprint drift, not compiler errors or missing
feature counts. [Core source conformance](../artifacts/core-functionality-audit/dt-conformance-current.json)
is revision 215, safety-ready/no blockers, with 80 unverified capability-evidence
slots across 24 modules; that is a separate ledger, not 80 reproduced defects.

At that audit checkpoint the Mac was locked and no rendered tour was claimed.
It is now unlocked; the bounded Safari217 check reproduced the setup-entry defect
described below, without completing rendered multi-account or device acceptance.
Authentication sessions created by the audit
were revoked and refused afterward; no domain command, provider inference, email,
SMS or restore job was dispatched. Owner direction defers TestFlight to prioritize
functional closure. Do not waive Simulation, recovery or actual user-outcome tests.

The method follows [React Native's testing distinctions](https://reactnative.dev/docs/testing-overview),
[explicit idempotent API request identity](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/)
and [TanStack's configurable read retry contract](https://tanstack.com/query/latest/docs/framework/react/guides/query-retries).
Existing source behavior, rather than these general references, establishes each
finding. A successful read is not proof an earlier ambiguous write committed.

### Course and class examinations

The local physical-examination path uses the same room, policy, Offer, revision,
attendance, marks and publication owners for a class or configured course.
Migration 288 preserves legacy identifiers and freezes canonical person/enrollment
evidence for course candidates. The PostgreSQL class regression retains Student
selectors and class result provenance. The compiled HTTP course practical
exercises a distinct invigilator, room/date amendment, renewed acceptance,
attendance, incident, examiner, moderation and private learner results. The
isolated COW viva exercises automatic marking, multi-course report publication,
and unchanged Live and sibling state. A reviewed elective transfer after freeze
retains the original candidate and enrollment revision through amended Calendar
and published marks. Fifteen targeted PostgreSQL/API tests pass against a fresh
17 database migrated through the final migration 288. [Backend receipt](../artifacts/core-completeness-2/examinations/backend.json)
· [COW acceptance](../backend/test/academic-offering-worlds.integration.test.ts).

The rendered officer changed the room, the invigilator accepted the replacement
duty and the officer confirmed readiness. The learner saw the revised room and
received 403 from the private sitting endpoint. A second rendered run used a UTC
institution and an Asia/Kolkata device. The officer changed 09:00 to 10:00 UTC
using the date/time control, the invigilator accepted again, and the learner's
Calendar showed 10:00–11:00 UTC. The compiled API regression also checks a
Kathmandu schedule whose institution date differs from UTC. [Room read-back](../artifacts/core-completeness-2/examinations/browser-room-revision.json)
· [Time-zone read-back](../artifacts/core-completeness-2/examinations/browser-time-zone.json)
· [Time-zone HTTP receipt](../artifacts/core-completeness-2/examinations/backend-time-zone.json).

The mounted mobile test switches class and course in one workspace and exercises
exam, practical and viva in both. It checks exact selector identity and review
before dispatch. Mobile type checking, all 2,001 mobile tests, 45 release guards
and strict Simulation conformance revision 229 pass. The app's course
marksheet HTML rendered as a one-page WebKit fixture and was visually reviewed.
The authenticated print dialog and native sharing require separate checks.
[Mounted authoring test](../mobile/test/assessment-authoring-mounted.test.ts)
· [Rendered fixture PDF](../artifacts/core-completeness-2/examinations/marksheet-webkit-fixture.pdf).

The subsequent marksheet redesign uses the same authenticated print path.
Chrome printed the shared template as A4 for a one-course exam, a semester GPA
card with a separate cumulative appendix, and a class percentage report.
A long Simulation fixture checked continued table headers, row completeness and
the per-page watermark. Focused tests cover grades-only and withheld records
alongside percentage and GPA. [Marksheet tests](../mobile/test/published-marksheet.test.ts).

Separate local reliability checks reproduced four-client pool saturation,
queued timeout and recovery on PostgreSQL 17.11. A retained compiled revision
224 Facilities path served 72 signed-in reads across 12 six-request waves
with p50 27 ms, p95 89 ms and max 109 ms. An authenticated 393,916-byte photo
upload, identical-command replay and SHA-256-checked private download passed.
Anonymous download returned 401. The final pool had four idle clients and zero
acquisition failures. This used temporary disk, one warm fixture and disabled
workers. Hosted storage, sustained capacity and old/new revision overlap remain
open. Mid-write failure at the final attachment path is a source-derived
recovery gap and needs a separate test and repair.
[Pool test](../backend/test/database-pool-telemetry.integration.test.ts)
· [File finalization](../backend/src/facilities/facilities-artifacts.ts).

## Isolated app2 deployment

`https://app2.thatcampus.com` serves the isolated DT backend and sole Expo web app through dedicated edge/Cloud Run resources, identities, separate Live/Simulation databases on shared PostgreSQL 17 and private persistent files. The owner chose to retain the shared server and existing limits: no new server, resize or pool/concurrency increase. Old ERP and maintained Mac development remain separate targets. Operations and code-versus-data rollback belong to the [DT runbook](../deploy/dt/README.md).

Conformance **312** serves app2 from `d1385fff4d897a39fbf4e6635fff1bf568bdf356`
at 100% traffic on `thatcampus-dt-r-d1385fff4d89-47268019184-1`. The release
includes first Attendance marks, Dining draft creation, scoped Visit plan
reads and exact Facilities acceptance with recovery. CI passed 336 isolated
PostgreSQL cases with zero skips, 610 fast backend, 37 source/auth, 2,103
mobile and 45 release guard tests. The migration job, candidate and public
smoke passed. The iPhone build was updated separately to 30 and observed
running. The new workflows have no authenticated production or physical
device acceptance yet. [Actions run](https://github.com/EduveraIITA/Eduvera/actions/runs/47268019184) · [Release receipt](../artifacts/assistant-chat-cutover/app2-release-47268019184/release.json) · [CI and public readback](../artifacts/assistant-chat-cutover/app2-release-47268019184/verification.json)

Previous release **309** served app2 from `0d0693c467c4a5c9b4cfe705df3cc56291b3c505`
at 100% traffic on revision `thatcampus-dt-r-0d0693c467c4-47165751940-1`.
The one-attempt migration `thatcampus-dt-migrate-t9mlb` succeeded and candidate,
post-migration and public smoke passed. The public readback confirmed the release
identity, database and event readiness and the anonymous Assistant boundary.
CI passed all 308 isolated PostgreSQL tests with zero skips, 610 fast backend
tests, 37 source/auth tests, 2,103 mobile tests, 45 release guards and the Expo
web export. Both A2UI queue orders passed with the two-connection application
pool using separate fixture coordination connections. The lint gate accepted
42 unchanged existing errors. Authenticated hosted Assistant checks remain open.
[Actions run](https://github.com/EduveraIITA/Eduvera/actions/runs/47165751940) · [Release receipt](../artifacts/assistant-chat-cutover/app2-release-47165751940/release.json) · [CI and public readback](../artifacts/assistant-chat-cutover/app2-release-47165751940/verification.json)

Conformance **241** serves app2 from `519afb470687404a4a70094ba38400a8539738cc`
and Cloud Run revision `thatcampus-dt-r-519afb470687-46060541268-1`. The
release smoke verified readiness, Expo delivery, deep links, WebAssembly and
anonymous access boundaries. [Actions run 46060541268](https://github.com/EduveraIITA/Eduvera/actions/runs/46060541268).

In the authenticated phone-width browser, tap opened the full conversation,
long press copied the reply, and Stop interrupted the server request or a
pending local command. The Assistant pointed to real form controls after
scrolling. Manual browser scrolling exposed the final form control with a short
reply, a multiline draft and the working composer. The iPhone 15 simulator
rendered the original campus-setup screen with the UIKit tray below the chat
and its final control and note above the reply after scrolling. Signed iPhone
build **16** installed and launched on the connected physical phone. The
physical screen check was blocked by the device display and Mirroring state.

Conformance **240** serves app2 from `1a8e08c7c5c05c25c895a3b02c6bb2dcf60e7e1e`
and Cloud Run revision `thatcampus-dt-r-1a8e08c7c5c0-46049750671-1`. Candidate
and public smoke verified the release, readiness, Expo web, deep links,
WebAssembly and anonymous access boundaries. [Actions run 46049750671](https://github.com/EduveraIITA/Eduvera/actions/runs/46049750671).

Authenticated browser QA on isolated data opened the campus creation form,
filled the name through A2UI and reached onboarding after exactly one confirmed
create request. Take over stopped a delayed UI action. The LuLu Mall Lucknow
journey found the publisher's three floor plans and previewed the confirmed
Ground Floor download with the compact Assistant still visible. Separate
Assistant requests exercised live keyless public search and page reading
through the A2UI source cards. Signed iPhone build **12** passed Expo ABI checks,
was installed on the connected iPhone 15, and was observed running after
launch. The interactive campus and public web flows were exercised in the
browser fixture.

Release 220 retains catalogue recovery, assignment handover and future examination
amendments, and adds canonical course teaching/results/reports/Calendar, reviewed
elective/Finance transfer, four encrypted browser journal families and durable
account verification/reset intent. Actual mail stages remain separately qualified.
[Current owning status](blueprint/IMPLEMENTATION_PLAN.md#core-functionality-closure)
separates local delivery from serving and rendered acceptance.

The [manual220 seal](../artifacts/core-completeness-2/review/manual-seal-220.json) binds `sha256:6273f9bdc7c943497c299d45844694fde9d35f2da4e3adc1ef04423a5d0e9d73`; actual CI, deployment and post-release reads below identify the same source. These checks do not promote the retained capability or native-retirement inventories.

[Release 220 CI](../artifacts/core-completeness-2/ci-220-verification.json) passes all217 PostgreSQL cases/43 files with zero skips/todo. The [local source summary](../artifacts/core-completeness-2/postgres/reviewed-source-final.json) preserves its earlier217/43 baseline and final overlapping36-,7- and6-case affected native/COW/compiled-HTTP slices with exact zero-client cleanup. Those slices are not added into another matrix total; the earlier [natural-close cleanup](../artifacts/core-completeness-2/postgres/final-cleanup.json) remains retained evidence.

[CI](../artifacts/core-completeness-2/ci-220-verification.json) records571 fast tests/90 files,37 source/auth tests/4 files,1980 mobile cases,45 release guards and strict conformance/types/build/web-export checks. The lint gate retains42 exact unchanged errors, with no new errors or warnings. [Local mobile evidence](../artifacts/core-completeness-2/mobile-final.json) separately includes the production iOS export. [Parity](../artifacts/core-completeness-2/parity/review.json) binds45 current paths at `a86bebdbdbf468f0389a7125c776366ffa08f1ae2ecd05dd97cebdad4ddafc47`, retaining52 older source drifts,129 routes,29 implemented-unverified groups and80 capability entries. Model Core's separate80 unverified evidence slots remain.

[Ten rendered checks](../artifacts/core-completeness-2/rendered/final-acceptance.json) pass in the isolated393×852 IAB Live-web fixture: Finance decision with Today/Work task removal without reload, assessment/report discovery, letter-grade moderation/publication, exact elective continuation and Back, atomic transfer, historical Finance readback, pre/post-effective timetable and learner percentage/grade/GPA reports with frozen precision. Owned accounts were signed out, Metro stopped and the fixture DB dropped with zero clients and no forced disconnect; no production mutation or provider message occurred. Earlier rendered failure screenshots remain beside the final receipt. This is not Safari, a newly installed native build, all-role handover, physical offering-exam amendment, rendered amber/hosted Simulation or actual print/PDF-renderer acceptance. HTML/formatting checks do not close printing.

The approved Resend sender was enabled with managed secret version 1 in release 220 mail-only revision `thatcampus-dt-mail-b8fac640-1794162217151`; image, non-mail settings and capacity are unchanged. [Actual mail outcome](../artifacts/core-completeness-2/email/live-acceptance-followup-220.json) records 2 inbox receipts from 2 of three approved sends. The original verification email confirmed the address, and the original invitation gave the same verified account member access. The password-reset email is still unsent pending the user handoff. In release 220, the invitation code remained in the browser address until the campus opened. Provider acceptance, inbox arrival and recipient action are distinct; no universal delivery guarantee, fresh unverified-invite OTP coverage or fourth message is claimed. Optional SMS remains disconnected.

The predecessor catalogue-refusal [manual conformance217](../artifacts/core-functionality-fixes/review/manual-seal-217.json)
retains fingerprint `sha256:8e3f3ba618058e5b76452f990d032e169d4d1f56c341c82b2940e7e2bdd2e775`.
[Shared tests and web/iOS bundles](../artifacts/core-functionality-fixes/release-local-checks-217.json)
pass; the [source review](../artifacts/core-functionality-fixes/review/catalogue-refusal-217-source-review.json)
and [native review](../artifacts/core-functionality-fixes/parity217/review.json)
preserve their stated limits. All 53 unrelated native findings and 80 capability
evidence slots remain. Old/pinned worlds are not rewritten, standalone indexes are
outside constraint-name preservation, and no provider or worker was introduced.
Email delivery, completed rendered multi-account journeys, the renewed iPhone
install, hosted historical Simulation recovery and broader lifecycle gaps remain open.

Conformance **225** serves app2 from source `182b012b2ea1edd2d01b11c8017637747eecc3f5` and revision `thatcampus-dt-r-182b012b2ea1-42558280411-1`. Campus invitation links clear their proof from the browser address and the join form. [Actions run 42558280411](https://github.com/EduveraIITA/Eduvera/actions/runs/42558280411).

A new recipient completed the actual invitation in a 393 px browser using the compiled API and an isolated TLS mailbox. The mailbox received one invitation and one separate six-digit proof. The verified account opened Work with member access and received 403 for People management. A synthetic link confirmed the cleanup on app2. [Invitation evidence](../artifacts/core-completeness-2/email/invitation-acceptance-225.json) · [Live readback](../artifacts/core-completeness-2/email/invitation-225-live.json).

An isolated assignment journey exercised learner submission, campus administrator handover, the replacement reviewer’s Work task and learner feedback. The original attempt and manifest matched after review. The compiled API denied the former reviewer after revocation. [Browser checks](../artifacts/core-completeness-2/rendered/assignment-handover-4ebd9ec4/browser-ui.json) · [Compiled API and database checks](../artifacts/core-completeness-2/rendered/assignment-handover-4ebd9ec4/journey.json).

Conformance **224** shipped to app2 from source `77cb27766bab5e201f58b0933326e4675f009c90` and revision `thatcampus-dt-r-77cb27766bab-42521304159-1`. The verification and password-reset links carry the proof into the app without a token field. [Actions run 42521304159](https://github.com/EduveraIITA/Eduvera/actions/runs/42521304159).

[Account link checks](../artifacts/core-completeness-2/email/account-link-ui-224-local.json) cover 29 focused cases, mobile type checking and 320/393 px rendered browser checks with synthetic links. The live reset form shows only the two password fields and removes the proof from the address. [Live readback](../artifacts/core-completeness-2/email/account-link-ui-224-live.json).

Conformance **220** shipped to `https://app2.thatcampus.com`, source `b8fac640ce16c56016615ce1a2ebdbc7ed21e7f1`, image digest `sha256:8e31ff71964c84c60e9500a0f73149d0ca61810cae3b1257b2f07fdf37af6101`. [Actions run 42506869281](https://github.com/EduveraIITA/Eduvera/actions/runs/42506869281) and the [release receipt](../artifacts/core-completeness-2/ci-release-42506869281/release.json) record CI release revision `thatcampus-dt-r-b8fac640ce16-42506869281-1`, one-attempt migration `thatcampus-dt-migrate-jxr4g` and candidate/public smoke. [Actual CI](../artifacts/core-completeness-2/ci-220-verification.json) passes 217 PostgreSQL cases across 43 files with zero skips/todo, 571 fast backend cases/90 files, 37 source/auth cases/4 files, 1980 mobile cases and 45 release guards, plus strict conformance/types/build/web export. The lint gate accepts 42 exact unchanged prior errors; ordinary whole-backend lint is not clean. [Live reads](../artifacts/core-completeness-2/cloud-read-220.json) pass for director, faculty and student with every owned session revoked and refused; the bounded first-page course/Calendar reads do not establish a nonzero production course cycle. Email configuration and recipient acceptance are recorded separately below. Physical installation/performance, rendered amber/hosted Simulation, actual printing, all-role journeys and sustained capacity remain open.

The [Safari218 diagnostic](../artifacts/core-functionality-fixes/rendered-browser-218.json) retains the reproduced parent setup-journal warning. Conformance219 admits only its existing SHA256-scoped institution-commands namespace within the finite manifest/chunk grammar; AES-GCM key-bound encryption, nonextractable IndexedDB keys, actor/campus/world/origin validation and credential/native-option denials remain. No journal was renamed and no unknown intent was cleared or replayed. The [actual-hook/storage proof](../artifacts/core-functionality-fixes/email/setup-browser-storage-source.json) records 26 focused passes and mobile types. The [bounded Safari219 check](../artifacts/core-functionality-fixes/rendered-browser-219.json) opens parent setup and the academic form without the storage warning; no values or business changes were submitted, and the owned session was signed out and window closed. [Manual conformance219](../artifacts/core-functionality-fixes/review/manual-seal-219.json) binds `sha256:2dab217f10e110cba760059499157741e95070981dff81cac11d67b1d0c1c278`; [native review](../artifacts/core-functionality-fixes/parity219/review.json) retains all53 findings and80 capability-evidence slots. At that219 checkpoint, the three source-observed prefixes, fees-operations, event-admin and academic-register-action, remained unadmitted; source220 admission is recorded separately above. The predecessor [manual218 seal](../artifacts/core-functionality-fixes/review/manual-seal-218.json), [first218 failed packaging log](../artifacts/core-functionality-fixes/cloud-build-218-first.log) and [reviewed218 build repair](../artifacts/core-functionality-fixes/local-build-repair-218.json) remain distinct evidence. This is read-only director UI acceptance, not successful setup mutations, all-role workflows, native installation or rendered Simulation acceptance.

The [read-only Safari217 handover check](../artifacts/core-functionality-fixes/rendered-handover-217.json) opened five published metadata rows, one pending-review detail and three eligible reviewer choices; no value was selected or submitted. This does not establish a completed handover mutation or multi-account acceptance. The [Safari217 assessment read](../artifacts/core-functionality-fixes/rendered-assessment-217.json) showed a future online assessment with zero learners and existing internal fixture instruction/provenance copy. That confirms the tracked offering-roster integration gap and a product-data cleanup need that must preserve immutable published evidence. No marking or physical schedule amendment was performed; rendered amendment acceptance remains open.

Release 215 restricts teaching-context horizon expansion to activity sources, preserves the caller transaction, adds bounded pool acquisition/lease telemetry, and returns a canonical read-versus-unconfirmed-action 503 for exact acquisition failures, including Fastify's pre-controller rate-limit hook. [Real pool tests](../artifacts/app2-cloud-deployment/pool-telemetry-validation.json), [source/safety review](../artifacts/app2-cloud-deployment/215-independent-source-and-seal-review.json), the retained red regression and CI cover these changes. Pool size remains four. The earlier 214 failures below remain evidence; the latest passes do not identify their historical cause.

The [8 November functional audit](../artifacts/core-functionality-audit/review.json) records the pre-closure serving release215. Director, student and faculty [ordinary native-API tours](../artifacts/core-functionality-audit/cloud-personas.json) pass with five/four/four concurrent map reads in 3154/2768/3165ms, expected management refusals and owned-session revocation. Main-pool metrics show zero held/waiting clients at both observations and zero recorded acquisition failures; these counters do not cover every Simulation pool or establish uninterrupted availability. The [readiness probe](../artifacts/core-functionality-audit/cloud-readiness.json) returns onboarding/profile successfully, optional SMS unavailable and Assistant `ready=false`. [Current flags](../artifacts/core-functionality-audit/provider-config.json) show transactional email disabled and the Vertex allowance expired at `2026-11-08T00:00:00Z`. No email, SMS, inference or domain command was dispatched. Distribution is deferred by the owner while core closure is prioritized.

The serving fixes retain the full 56-day attendance comparison and bounded occurrence hydration from 213; [independent review](../artifacts/app2-cloud-deployment/performance-independent-review.json), [attendance evidence](../artifacts/app2-cloud-deployment/attendance-query-optimization-receipt.json) and [hydration evidence](../artifacts/occurrence-hydration-20261031/validation.json) preserve their scope. The [214 local recovery review](../artifacts/app2-cloud-deployment/notification-recovery-review.json) records exact source hashes, primary PostgreSQL documentation, 7/7 real PG notification parity cases, 39 existing notification checks and 207 focused mobile cases including 11 actual QueryObserver recovery cases. The canonical current-visibility predicate, assigned-work-only gate, complete unread count and filtering before LIMIT remain; one statement/client reuses unread authorization. [Local four-client load proof](../artifacts/app2-cloud-deployment/notifications-concurrency-local.json) preserves identical results for 20 bell reads plus four native session restores. [Nine worker PG cases](../artifacts/app2-cloud-deployment/bridge-native-tests-final.json) include the actual mixed academic/activity COW checkpoint: activity-only horizon expansion, source-neutral retained finalization, current-policy refusal and unchanged Live/sibling. The [owned notification DB was removed](../artifacts/app2-cloud-deployment/notifications-cleanup.json).

**Transition failure is retained.** Earlier [213 physical restore failures](../artifacts/app2-cloud-deployment/native-pool-recovery-213.json) and the [first 214 native login failure](../artifacts/app2-cloud-deployment/concurrent-native-214-transition.json) are not erased by later passes. [Read-only diagnosis](../artifacts/app2-cloud-deployment/pool-214-diagnostic-review.json) correlates the first 214 login with pool acquisition failure, old/new process overlap reaching ten runtime connections, a progressing older transaction and a nested notification statement timeout. [By 10:52 UTC](../artifacts/app2-cloud-deployment/pool-drain-review-214.json), only the current listener/four idle API clients remained without blockers. A [transaction-local JIT-off read](../artifacts/app2-cloud-deployment/bell-jit-readonly-214.json) took 1068ms and rolled back its setting; it is not a same-session on/off causality test. No persistent JIT/server setting or concurrency increase was made. Do not describe the upgrade as uninterrupted.

A later failure at 11:06 UTC occurred after the old process had drained: map and personal-context requests again timed out waiting for a pooled client. The [later diagnostic review](../artifacts/app2-cloud-deployment/pool-214-later-diagnostic-review.json) retains both request IDs and unsuccessful reproduction attempts. Fresh map/mine/bell reads, a fair JIT on/off pair and 90-second periodic-worker sampling subsequently passed; they do not identify the cause or close intermittent reliability. Idle PostgreSQL sessions alone do not prove clients were returned to the application pool. No persistent JIT or capacity setting was changed.

After drain, [three hosted waves of six concurrent native API reads](../artifacts/app2-cloud-deployment/concurrent-native-214.json) all pass in 2636/2553/2476ms with pool 4 unchanged, followed by owned-session revocation/refusal. The [15-check native API tour](../artifacts/app2-cloud-deployment/native-read-214.json) passes: workspace 2437ms, In & Out 103ms, visit options 189ms, scene 350ms, session/me, directory, resources/states, logout and revoked-session refusal. The scene contains 3 mapped buildings, 84 rooms, 261 fixtures and 269 recorded states. Earlier [212/213 stopped-restore samples](../artifacts/app2-cloud-deployment/workspace-baseline212-timing.json) and [213 timing](../artifacts/app2-cloud-deployment/workspace-optimized213-timing.json) remain historical evidence. None is a sustained-load, occupancy or physical frame-rate measurement.

[Six rendered browser checks on 214](../artifacts/app2-cloud-deployment/browser-cloud-214.json) pass for the fresh floor canvas, mapped computer availability/status, exact report holding/room prefill, Report Back with exact floor/room/computer and visible canvas, Campus clearing stale resource/interior intent, and canonical first-floor selection. No report was submitted. This verifies the reproduced blank-floor/Back correction in that browser scope; the historical transient outdoor issue remains unclosed. The earlier [213 browser record](../artifacts/app2-cloud-deployment/browser-cloud-213.json) remains the before-fix evidence. [During-214 existing-target proof](../artifacts/app2-cloud-deployment/old-deployments-preserved-214.json) records all four old serving revisions/traffic unchanged and no old service mutation; the [post-213 health record](../artifacts/app2-cloud-deployment/old-deployments-preserved-213.json) retains its earlier health checkpoint.

Permanent-origin native Release build 3 is [installed](../artifacts/app2-cloud-deployment/ios-build3-install.json), with [origin/version](../artifacts/app2-cloud-deployment/ios-build3-origin.json), [ABI](../artifacts/app2-cloud-deployment/ios-build3-abi.json) and [code-signing](../artifacts/app2-cloud-deployment/ios-build3-codesign.log) checks. Recorded iPhone checks showed Today and the campus map loading. Device Hub coordinate input did not reliably reach the device; the owner's In & Out/Arrange visit check remains pending. There is no full physical tour, mutation, sustained frame-rate, thermal or battery acceptance. The normalized-origin restore policy forgets a credential for another origin locally and never sends it to app2 or resets the password. Earlier Mac-tunnel hardware evidence is distinct. Build 3's Personal Team profile expired `2026-11-07T04:18:20Z`; no Expo Updates delivery is configured, and native UI changes require rebuild/reinstall. Apple Support shows a case confirmation; paid enrollment/App Store Connect/TestFlight remain unconfirmed.

Forward migration 281 fixes migration 270's PL/pgSQL local `source_id` collision during role changes. The [fresh PG receipt](../artifacts/app2-cloud-deployment/role-source-forward-migration-receipt.json) retains 5/6 before, 6/6 after and 42/42 full checks with zero skips. Function identity, privileges, SECURITY INVOKER, search path and 15 triggers remain. Ordinary `SimulationWorldService.open` refuses an old 211 capture with 409 `simulation_snapshot_incompatible` while its stored world/rows/functions remain unchanged; this is not an automatic world upgrade. The [Core identity-port review](../artifacts/app2-cloud-deployment/core-identity-independent-review.json) retains 44 focused checks. [214 lint](../artifacts/app2-cloud-deployment/lint-214.log) accepts exact unchanged existing debt rather than clean ordinary lint. [Historical narrow acceptance](../artifacts/iphone-network-recovery-20261031/narrow-source-acceptance.json) retained 49 source-review findings; the current audit records 53 and 29 implemented-unverified groups; retirement/full-workflow acceptance remains open.

**Simulation restoration remains incomplete.** Continuation `22wz4` [failed](../artifacts/app2-cloud-deployment/restore-continuation-result.json). The [remaining-only plan](../artifacts/app2-cloud-deployment/simulation-postdata-continuation-plan-20261031.json) matches 4597 table counts and 238 sequence states, not full row-content hashes, and selects 17905 missing entries: 14707 foreign keys/3198 RLS flags. The newer [shared-capacity packet](../artifacts/app2-cloud-deployment/bounded-postdata-shared-capacity-plan.json), review hash `b1be4c07e1463bc874ab9ff9aacfa8b608c0223177dd70fd2c354c12277d24d9`, is [independently reviewed](../artifacts/app2-cloud-deployment/bounded-postdata-independent-review.json), with 18 passing policy cases and three additional failure probes. Its 900-second hard job timeout retains the eight-minute/1000-entry work ceiling, one restore connection, short transactions, health-paced pauses and an admission fence; a brief maintenance connection ends before DDL. The exact reviewed packet has been uploaded and job `thatcampus-dt-bounded-postdata` created with a 900-second timeout; it has never been executed. Fresh exact-job/archive/catalogue, terminal-controller, target-backend/prepared-transaction, shared-health and admission checks remain launch prerequisites. A source review or readiness probe does not prove restore capacity or authenticated-flow latency. Every bounded invocation/partial failure requires a fresh catalogue comparison and reviewed remaining-only plan. An ambiguous fence result needs its separate inspected recovery path; never retry DDL automatically. Preserve retained worlds and private archives.

**Still open:** hosted historical Simulation readiness, ordinary authenticated attachment upload/download after the passing [bounded file probe](../artifacts/app2-cloud-deployment/file-storage-verification.json), the owner's pending physical In & Out/Arrange check, full physical workflows/performance, sustained shared-capacity performance, wider parity and distribution. Heavy transfer interference remains recorded; no new server, resize or pool increase is authorized. The [provider window](../deploy/dt/README.md#exact-ci-release-sequence) ended `2026-11-08T00:00:00Z` without cloud inference acceptance.

## Native app

Live development is active at the maintained
[public HTTPS preview](https://quit-cloth-shore-listing.trycloudflare.com). The
normal web job runs `mobile/scripts/serve-web-preview.cjs --mode development
--metro-origin 'http://[::1]:8084'`, retaining the normal `dev.thatcampus.web` job,
loopback port 5173, existing Cloudflare process and same-origin API 8000 cookie/CSRF
ceremony. No Vite server is involved. The
[18 HTTP/WebSocket checks](../artifacts/native-web-ui-20261029/live-development-host-tests.log),
[real Metro probe](../artifacts/native-web-ui-20261029/live-development-existing-metro-probe.json)
and [isolated candidate](../artifacts/native-web-ui-20261029/live-development-host-root-candidate.json)
verify the bounded web recipe, HMR registration, API routing and denied development/
native surfaces. The [source receipt](../artifacts/native-web-ui-20261029/live-development-host-source-review.json)
and [independent review](../artifacts/native-web-ui-20261029/live-development-host-independent-review.json)
state their exact limits. The
[public activation receipt](../artifacts/native-web-ui-20261029/live-development-public-activation.json)
records the running managed development job, signed-in app, public Visits route,
API readiness and denied inspector/control/native-bundle paths. The
[rendered source probe](../artifacts/native-web-ui-20261029/live-development-hmr-source-probe.json)
confirms Fast Refresh without reload for one component edit and exact restoration;
input survived both updates and the owned probe input was then cleared. An
already-open frozen client needs one refresh; subsequent supported source edits
use Fast Refresh. Hook/signature changes can still reset state.
The eager initial web graph is about 16.7 MB in the candidate and is a deliberate
development tradeoff, not production readiness.

The [native proxy transport review](../artifacts/native-device-auth-20261031/native-proxy-source-review.json)
reproduces a cookie-free, no-Origin native login being rejected before the API
with403 plain text. The isolated candidate returns the API's400 JSON validation
for the same empty request. Its24 HTTP/WebSocket/proxy checks preserve exact
browser Origin/CSRF, Host, cookie isolation, selected-world headers and denied
debug/native bundle paths. Explicit native JSON account ceremonies and presented
native Bearer API requests use no invented browser Origin or Set-Cookie; the API
still owns authentication and authority. These source and no-credential probes
are separate from managed-host activation and actual physical sign-in evidence.

The reviewed gateway is now activated on this Mac. A
[public no-credential native probe](../artifacts/iphone-login-testflight-20261031/public-native-proxy.json)
reaches the API's400 JSON validation without cookies, and an ordinary
[IIITA credential probe](../artifacts/iphone-login-testflight-20261031/iiita-credential-probe.json)
authenticates successfully; that temporary probe session was immediately revoked.
This confirms the public native auth path separately from the bounded physical
sign-in evidence above. The owner chose Individual Apple Developer enrollment;
the official Mac app now immediately reports “Unable to Continue” and directs
the account to Apple Developer Support. The existing Support tab now shows a
case confirmation. This does not establish a paid team, App Store Connect app
or TestFlight upload; none has been confirmed. The
[TestFlight runbook](../mobile/README.md#testflight) preserves the local archive
workflow and actual SQLCipher encryption review.

The historical static [routing receipt](../artifacts/native-web-ui-20261029/native-web-cloudflare-preview.json)
records public authentication and authorized data, campus-map rendering, deep-route
reload and Copy, nine host HTTP checks and independent review. That export is
`artifacts/native-web-ui-20261029/native-only-ports-final-universal-export`.
The [static HTTP validation](../artifacts/native-web-ui-20261029/native-only-public-http-validation.json)
verifies20 real local/public requests, including deep routes, exact current entry
scripts and dependency-matched CanvasKit bytes. The
[deployment preparation](../artifacts/native-web-ui-20261029/native-only-final-export-deploy-preparation.json)
records the prior native supervisor backup and33 retained immutable lazy assets
for already-open native-web tabs; no old frontend feature/build maintenance occurred.
Static mode remains for rollback and reviewed release exports; it requires a new
export for source changes. Quick Tunnel addresses are temporary, SSE is unavailable,
and existing ordinary HTTP polling remains. API configuration/history and frozen
old frontend rollback source are retained. The [runbook](../mobile/README.md#this-macs-managed-public-preview)
records the host modes and managed-job replacement procedure, including waiting
for asynchronous removal before bootstrap; legacy rollback was not executed. This preview
routing change closes none of the 29 groups' Live/Simulation, recovery or cutover gates.

One earlier public-campus check produced a blank canvas that survived Close/Fit
and recovered after reload. The repeated map, loaded Assistant bubble and Copy
check passed, but the cause remains unconfirmed. The
[bounded renderer review](../artifacts/native-web-ui-20261029/public-campus-transient-review.json)
records this open issue; no speculative renderer fix or recovery acceptance is claimed.

The universal React Native target has a maintained
[current-active inventory](../mobile/parity/active-web.json):129 mounted canonical
web paths,29 capability groups and78 capability entries. The
[native-only checkpoint](../artifacts/native-web-ui-20261029/native-only-final-verification.json)
records 1604 passing mobile tests, whole-mobile TypeScript and web/iOS/Android
exports at that boundary; the newer In & Out checks below supersede its test count. The [bounded reconciliation](../artifacts/native-web-ui-20261029/native-only-source-reconciliation.json)
and [independent review](../artifacts/native-web-ui-20261029/native-only-inventory-independent-review.json)
verified 1424 watched sources at that checkpoint, zero drift, ten passing maintained gate
tests and the expected retirement exit1/29blockers. No statuses or acceptance
arrays were promoted. Earlier fingerprint receipts below are historical provenance. The [current source closure review](../artifacts/native-web-ui-20261029/current-source-review-reconciliation.json)
reconciles the original1323 paths; the
[current bounded reconciliation](../artifacts/native-web-ui-20261029/google-assistant-parity-source-review.json)
and [parent-control review](../artifacts/native-web-ui-20261029/migration203-insights-parent-button-review.json)
record the earlier1337-path boundary. The [iPad split reconciliation](../artifacts/native-web-ui-20261029/assistant-ipad-split-parity-reconciliation.json)
records the earlier1354-path boundary. The
[public-host reconciliation](../artifacts/native-web-ui-20261029/native-web-cloudflare-parity-reconciliation.json)
adds the independently reviewed host as path1355, preserving every prior source
fingerprint, route and capability status. The
[source check](../artifacts/native-web-ui-20261029/native-web-cloudflare-source-check.json)
reports zero drift; the [retirement check](../artifacts/native-web-ui-20261029/native-web-cloudflare-retirement-check.json)
still blocks all 29 groups.
All 29 groups have source implementations recorded as implemented-unverified. Bounded [web assigned Insights](../artifacts/native-web-ui-20261029/migration204-web-insights-acceptance.json) and [iPhone Assistant](../artifacts/native-web-ui-20261029/migration203-iphone-assistant-runtime.json) receipts now populate their corresponding acceptance references; remaining group capabilities/platforms remain open.
**All 29 groups still block
retirement** through remaining functional acceptance. The active-route check
excludes redirect-only persona URLs and unmounted abandoned pages while retaining
current history, Core and Campus Lab. See the
[retirement gate](../mobile/PARITY.md#active-web-retirement-gate) for commands,
exact blocking paths/modes and required platform/Simulation/recovery/visual receipts.
A passing structural inventory is separate from working browser/native parity.

The final bounded source-port coverage combines the
[72-route account/workspace review](../artifacts/native-web-ui-20261029/source-port-completeness-half-a.json)
and [57-route operating review](../artifacts/native-web-ui-20261029/active-operating-port-source-audit.json):
their disjoint sets exactly cover all 129 inventory paths. These reviews followed
reachable screen bodies, query/local modes, actions and current owning APIs; they
were not route-presence or generic-form checks. All screen/control omissions they
identified now have universal source ports. The
[four-port closure](../artifacts/native-web-ui-20261029/four-port-source-completion.json)
records verification-email/security entry, manual reset/confirmation/fresh-link
and post-reset sign-in continuation, Insights' browser civil-date control and
capability-gated Care Message reports. Its 49 focused checks and direct TypeScript
check pass; [independent auth review](../artifacts/native-web-ui-20261029/auth-port-independent-source-review.json)
closes the post-reset continuation finding. Gate
[management](../artifacts/native-web-ui-20261029/gate-management-source-review.json)
and its [root review](../artifacts/native-web-ui-20261029/gate-management-root-review.json)
cover pass issuance, volatile QR/expiry and explicit export; the
[operator port](../artifacts/native-web-ui-20261029/gate-operator-source-review/review.json)
covers language, section continuations, office call and authorized identity
references. These are source/focused-test results, not actual issuance, camera,
mailbox, provider or Live/Simulation writer acceptance. The
[original operator review](../artifacts/native-web-ui-20261029/gate-operator-independent-review.json)
identified private-photo cleanup and retained-preview P2s. The separate
[corrected camera delta review](../artifacts/native-web-ui-20261029/gate-operator-camera-delta-independent-review.json)
closes those exact findings against six corrected source/test hashes and 109
independently rerun tests, including 11 camera lifecycle checks. Actual
browser/simulator/emulator camera interoperability remains unverified.

<a id="in-out-ui"></a>

### In & Out layout and draft protection

The shared Visits list has a compact Arrange action, integrated search/clear and
one period control; the operator uses localized compact search and counted status
choices. Repeated headings and oversized routine actions are removed. The
[owner UI review](../artifacts/native-web-ui-20261029/in-out-ui-root-source-review.json),
[independent review](../artifacts/native-web-ui-20261029/in-out-ui-independent-source-review/review.json)
and [count-label follow-up](../artifacts/native-web-ui-20261029/in-out-ui-independent-source-review/count-label-review.json)
bind these source changes. The
[form layout receipt](../artifacts/native-web-ui-20261029/in-out-form-layout/review.json)
records compact actions, labelled selections and picker bodies that retain the
parent draft and open at Search.

The [local Back contract](../artifacts/native-web-ui-20261029/back-local-draft-source-review.json)
allows `preservesDraft` only with a reviewed local callback. It keeps busy/source
checks and SDK prevention armed; actual route removal and active-tab reset still
guard the hidden parent. The
[caller correction](../artifacts/native-web-ui-20261029/in-out-draft-guard/review.json)
keeps visit/sharing/visitor dirty guards active during choices or camera use.
Nested person/import Back asks before discarding only that child, checking its
source and exact opening epoch. The ordinary editor labels its actual return as
Visits for a new arrangement and Visit details for an existing one; the
[exact destination review](../artifacts/native-web-ui-20261029/in-out-editor-back-destination-independent-review/review.json)
and bounded rendered new/edit checks cover that label correction. The
[note handoff](../artifacts/native-web-ui-20261029/in-out-note-handoff/review.json)
requires Keep writing or explicit discard before opening sharing settings or an
invitation; changed text, competing attempts and lost world/mode/unmount leases
cannot clear the note. Existing Take over questions/Stop sharing dialogs also
[disclose note loss when relevant](../artifacts/native-web-ui-20261029/in-out-sharing-confirmation-copy-delta.json),
with a separate [independent copy review](../artifacts/native-web-ui-20261029/in-out-sharing-confirmation-copy-independent-review/review.json).
Empty notes add no handoff prompt or extra consequential-action dialog.

Bounded real candidate checks show the
[hidden-draft active-tab reset prompt](../artifacts/native-web-ui-20261029/in-out-hidden-draft-reset-guard.png)
and [compact iPhone Visits view](../artifacts/native-web-ui-20261029/in-out-visits-iphone-compact.png).
These are selected layout/navigation checks, not acceptance of every Gate writer,
QR, camera, person import or invitation. The earlier
[verification receipt](../artifacts/native-web-ui-20261029/in-out-live-final-verification.json)
binds 1630 passing tests, whole-mobile TypeScript and successful web/iOS/Android
exports to unchanged reviewed sources and exact exported bundle hashes. These
exports verify compilation, not new store-signed binaries. The
[rendered tour](../artifacts/native-web-ui-20261029/in-out-rendered-verification.json)
also covers current visit details/editor/sharing, operator, approvals, records,
management and visitor-entry navigation. Two unintended native text children in
records/recovery were removed; the [regression proof](../artifacts/native-web-ui-20261029/gate-raw-text-render-fix/review.json)
and clean public renderer recheck cover that correction. The earlier
[source reconciliation](../artifacts/native-web-ui-20261029/gate-raw-text-source-reconciliation-supplement.json)
watched1426 sources with zero drift, ten passing inventory tests and the same29
retirement blockers. Earlier export/checkpoint hashes are historical. Android's final UI gestures remain
unverified after the earlier `noWindowsAvailable` blocker. No group acceptance or
retirement status is promoted by this bounded work.

The current visit card and group visitor-link source are bounded by the
[manager source/mounted checks (101)](../artifacts/native-web-ui-20261029/visit-onboarding-manager-source-review/review.json),
[manager independent review](../artifacts/native-web-ui-20261029/visit-detail-reference/manager-independent-review.json),
[public registration checks (64)](../artifacts/native-web-ui-20261029/visit-join-source-review.json)
and [independent continuation corrections](../artifacts/native-web-ui-20261029/visit-join-independent-review/corrected-review.json).
Invite visitors opens one group-link owner with explicit issue/reveal/replace/revoke
and user-chosen Share/Email/Copy; planned party size, self-registration and observed
Gate movement remain distinct. The own-participant route is minimized, with no
private organiser fallback or entry authority. Normal Login/MFA follows neutral
account creation; locator credentials stay out of journals and public continuation
is memory-only. The [integration review](../artifacts/native-web-ui-20261029/visit-detail-reference/integration-independent-review.json)
covers the exact source-read/privacy, public401 and host slices.

The [full mobile run](../artifacts/native-web-ui-20261029/visit-detail-reference/full-mobile-tests.log)
passes 1685 tests **before** the final narrow Gate recovery delta. The current
[21 focused tests](../artifacts/native-web-ui-20261029/visit-detail-reference/routing-mounted-tests.log)
cover source-unavailable editor retention with writes paused and definitive access
loss hiding private UI. Whole-mobile TypeScript and the
[universal export log](../artifacts/native-web-ui-20261029/visit-detail-reference/universal-export.log)
record web/iOS/Android compilation to `visit-detail-universal-export` at that
boundary. This is not one frozen 1685-test result after the last delta, a new
installed binary, or complete UI acceptance. Root's bounded iPhone simulator check
rendered the new card and Invite visitors CTA on an expired historical visit;
no link was issued, shared or delivered. The
[exact public host check](../artifacts/native-web-ui-20261029/visit-detail-reference/public-join-host.json)
proves document admission/rejection, not mailbox or registration completion.
[Activation 205](../artifacts/native-web-ui-20261029/visit-onboarding205-activation-verification.json)
now makes the reviewed backend available; email still needs configuration and no
external message was sent. Native associated-link launch, mailbox, OS share,
expiry/access-loss and interruption/relaunch tours remain unverified.

The [visitor parity reconciliation](../artifacts/native-web-ui-20261029/visitor-active-parity-reconciliation/review.json)
preserves all 129 frozen legacy routes, 29 group statuses and all acceptance arrays,
adding only two implemented-unverified native capabilities for80 entries and 1440
watched sources at its checkpoint. Ten inventory tests passed; retirement stayed
blocked by 29 groups. The later
[icon/dock reconciliation](../artifacts/native-web-ui-20261029/icon-polish/active-parity-reconciliation.json)
reviews 1443 fingerprints, preserves 129 routes/29 groups/80 capabilities and all
acceptance arrays, and passes ten inventory tests with zero source drift. The
retirement command still exits 1 for 29 blockers; this is source currency only.

The [feature icon source receipt](../artifacts/native-web-ui-20261029/icon-feature-source-review.json)
and [independent core review](../artifacts/native-web-ui-20261029/icon-polish/independent-review.json)
record semantic glyph/caller changes, existing theme colors, preserved target/label
relationships and the corrected unknown/prototype-name fallback. The
[dock owner receipt](../artifacts/native-web-ui-20261029/assistant-dock-glass-source-review.json)
and [independent dock review](../artifacts/native-web-ui-20261029/assistant-dock-glass-independent-review.json)
cover 33 focused geometry/selection/shell checks and TypeScript, four retained main
destinations plus a separate right-hand Assistant bubble using original artwork.
One measured native clear-glass selection uses public Expo/Reanimated APIs; it
snaps for Reduce Motion and has an opaque transparency/API fallback. These are
source/mounted results, not exact UIKit matched morph or native physics evidence.
The bounded [iPhone rendered review](../artifacts/native-web-ui-20261029/icon-polish/ios-rendered-review.json)
adds current Attendance/Assessments icon screenshots, a simulator video with
decoded selection-motion frames, retained-tab/reselect checks and Assistant
open/expand/collapse/close over the visible operating app. Its original bubble
mark is36pt. This portrait iPhone check is not all-layout/accessibility or workflow
acceptance; Android/browser visual and interaction review remains deferred together
before release.

The [native-only transition review](../artifacts/native-web-ui-20261029/native-only-transition-independent-review.json)
and [shared-wire extraction](../artifacts/native-web-ui-20261029/shared-wire-extraction-source-review.json)
remove active old-frontend runtime/type/build coupling. The extraction moves 195
type references into 48 neutral modules containing 356 required declarations:
354 retain exact declaration text, one gains export visibility and one uses a
private exact readonly tuple with no runtime export. All 157 import-only rewrites
preserved emitted JavaScript at extraction time; the later Gate-owner functional
change is explicitly separate. The current mobile compiler resolves zero old
frontend source files; whole mobile TypeScript and 33 focused shared-contract checks
pass. The [independent extraction review](../artifacts/native-web-ui-20261029/wire-extraction-independent-review.json)
found no actionable extraction P1/P2. Metro/build inputs and test dependencies are
native/shared-owned; the old CSS theme generator is removed, all four palettes and
radii [match exactly](../artifacts/native-web-ui-20261029/native-only-theme-value-proof.json),
and active [brand reference assets](../artifacts/native-web-ui-20261029/native-only-brand-source-proof.json)
are native-owned unchanged originals. The migration audit may still read frozen
registrations as evidence; retained old source is not an active frontend or an app
build dependency. None of this deletes rollback source or establishes functional
retirement: **all 29 groups remain implemented-unverified and the retirement gate
is blocked**. Physical-device checks are explicitly waived as a retirement
prerequisite, not reported as passed; browser/simulator/emulator, data/history,
Simulation/recovery and owner review remain required.

<a id="campus-rendering"></a>

### Campus rendering

The React Native campus renderer uses Skia2.15.2, Reanimated4.7.1,
Worklets0.13.0 and Gesture Handler3.3.0 with Expo58/RN0.88. The
[owning rendering contract](blueprint/CAMPUS_VISUAL_SCENES.md#universal-rendering)
records the primary research, Android surface/clipping choice, DT identity and
clock boundaries. Eight superseded native SVG files and their obsolete target
wrapper tests were removed after caller migration. The browser loads a matching
local CanvasKit WASM and font with their licences; it retains loading/error/retry.

The [actual Skia recording receipt](../artifacts/campus-skia-assets-20261029/render-receipt.json)
covers day/night scenery and interiors. Retained and whole-scene pixels match;
the first lamp fault compiles one element and records one resource picture,
preserving all static pictures. Repeat toggles compile/record nothing. These are
CanvasKit CPU/cache measurements, **not mobile frame-rate measurements**.
Camera oracle tests compare12,240 clamp/zoom results to shared geometry; people
checks retain source precedence, route/floor/closure/occlusion budgets, world
separation, distinct observation rings and confirmed Simulation time.

Physical iPhone follow-through found an expanded details sheet leaving too little
floor-map space and a retained fullscreen Modal covering a destination route.
The [floor/focus review](../artifacts/iphone-login-testflight-20261031/campus-floor-layout-source-review.json)
passes55 layout/camera/navigation checks and mobile TypeScript, including mounted
focus/Back and interior-selection regressions. Indoor details now rest compactly;
room/resource focus uses floor-local padding without moving authored geometry or
changing DT identities. The first rebuilt phone confirms a larger floor and
readable local focus. Its custom sheet exposed a separate dock-clearance issue:
the [panel-inset review](../artifacts/iphone-bottom-cropping-20261031/campus-panel-insets.json)
passes31 overlapping panel/camera checks and TypeScript. It reserves measured dock
space outside the bounded ScrollView instead of counting it as usable sheet
height. The final installed replacement shows the building's Ground floor action
and the floor's Building overview/Map controls above the dock. Fullscreen report
handoff and broader physical interaction/performance remain pending; these
overlapping suites are not an aggregate acceptance count.

The [final source validation](../artifacts/native-campus-skia-20261029/final-validation.json)
passes63 focused rendering/DT/camera checks,7 shared label checks,1432/1432
mobile tests and whole-mobile TypeScript. Web/iOS/Android Expo exports also pass.
Renderer sources stayed stable; the receipt records concurrent Auth changes during
the Android export, so these exports are not one frozen whole-application release.
The [Facilities handoff review](../artifacts/native-campus-skia-20261029/facilities-report-context-review.json)
covers exact resource/place-prefilled reports, invalid-link guidance, context
reset and23 passing checks. The reviewed native fingerprints were accepted
without changing any wider parity or platform-retirement gate.

[iOS](../artifacts/native-campus-skia-20261029/ios-build.log) and
[Android](../artifacts/native-campus-skia-20261029/android-build.log) Debug builds
succeeded with the existing campus-navigation module retained. The updated iPad
client opened the actual campus and exact resource-condition panel; see the
[native rendering capture](../artifacts/native-campus-skia-20261029/ipad-live-resource.png).
This establishes an installed native rendering path. Physical-device, low-end
hardware, sustained frame pacing, thermal and battery behavior remain untested
limitations; unavailable hardware checks do not block old-web retirement. Required
browser/simulator/emulator functionality and migration review remain open. The native preview is
served by the shared Metro on `http://localhost:8084`; `127.0.0.1` is not its bind.

Actual browser checks cover phone-sized search text, selection, building/floor
navigation, detailed room rendering and zoom. Two existing Simulation follow-up
journal namespaces were missing from the browser allowlist; the
[storage correction receipt](../artifacts/native-campus-skia-20261029/simulation-browser-storage-review.json)
covers exact hashed namespaces, encrypted recovery and cross-scope/credential
denial. No credential storage or generic namespace was added. A cold scenario
capture exceeded the original30-second transport budget; exact-original recovery
opened its own amber draft. This is recorded as recovery evidence, not a uniformly
fast capture claim. The concurrent native migration owner handles that bounded
transport correction; no backend seal or normal activation was changed by the
renderer work.

The [actual UI/DT receipt](../artifacts/native-campus-skia-20261029/ui-dt-verification.json)
records an ordinary exact-resource report in an owned isolated draft. The same
lamp changed from checked repair/no open reports to reported-not-working/one
open report on the amber map; its exact Live asset remained byte-for-byte equal
to the captured source. The session returned to Live and its temporary phone
viewport was reset. See the [amber result](../artifacts/native-campus-skia-20261029/simulation-lamp-fault.png)
and [unchanged Live result](../artifacts/native-campus-skia-20261029/live-lamp-unchanged.png).
The first post-report operations read hit a Simulation pool acquisition timeout;
one normal navigation retry succeeded. The backend owner is addressing the
unbounded temporal-lookup fan-out. This is a recorded recovery with an open
backend performance issue, not uniformly fast first-load acceptance. The exact
owned draft was handed to that owner for guarded cleanup; protected worlds were
not changed. Day/night rendering and unavailable-lamp cache tests cover the
visual condition; this actual isolated mutation was inspected in daytime.

The earlier navigation [full mobile source check](../artifacts/native-web-ui-20261029/migration-final-mobile-tests.log)
passes **1312/1312** tests; whole-mobile TypeScript and the web/iOS/Android exports
also pass. The [active-tab browser check](../artifacts/native-web-ui-20261029/migration-tab-reselect-browser-acceptance.json)
verifies different-tab retention, active Areas reset, cancellation, a retained
local policy draft across tab switches and explicit discard of that test draft.
The [rebuilt iPad check](../artifacts/native-web-ui-20261029/migration-tab-reselect-ipad-acceptance.json)
verifies native reselect, the clean destination-labelled header, portrait bottom
tabs and landscape sidebar. No owning domain command was submitted. The earlier
[browser receipt](../artifacts/native-web-ui-20261029/back-browser-acceptance.json)
covers one titled header Back, hierarchy without parent loops, retained filters,
Work origin, real Back/Forward, dirty-exit cancellation/approved leave and retained
tab drafts. The [native receipt](../artifacts/native-web-ui-20261029/back-native-acceptance.json)
covers actual iPhone/iPad simulator hierarchy and Account-origin returns, retained
iPad Scheduled filter and portrait bottom tabs. No Save/Submit/Send action was used;
the protected Attendance draft was not opened or changed. Device Hub edge-drag
attempts did not navigate, so native swipe acceptance remains open alongside
authenticated Android runtime, native dirty-exit dialogs, keyboard/VoiceOver/large text, scroll
position and rendered Simulation checks. These are bounded navigation checks,
not all-screen or all-form acceptance. The owning
[Back contract](blueprint/THATCAMPUS_OPERATING_EXPERIENCE.md#44-predictable-back-and-dismissal)
follows [Apple navigation](https://developer.apple.com/documentation/uikit/uinavigationcontroller),
[Android navigation principles](https://developer.android.com/guide/navigation/principles)
and the installed [Expo removal boundary](https://docs.expo.dev/router/advanced/prevent-screen-removal/).

The final bounded public-entry correction adds an anonymous-safe volatile lease
over the original invitation/form/session, focus and foreground. It prevents proof
or acceptance POSTs after a departed CSRF preparation and suppresses stale success
callbacks; an interrupted dispatched acceptance retains its existing unknown-result
recovery. The [18 focused checks](../artifacts/native-web-ui-20261029/final-public-entry-review-tests.log)
and [clean whole-mobile TypeScript check](../artifacts/native-web-ui-20261029/final-public-entry-review-typecheck.log)
are source proof only. Exact direct-read/hash boundaries are in the
[review receipt](../artifacts/native-web-ui-20261029/operations-calendar-reviewed-sources.json).
These checks performed no real sign-in, invitation or campus mutation and close
none of the 29 capability groups' runtime or retirement gates.

The earlier Assistant [test/build/export validation](../artifacts/native-web-ui-20261029/assistant-overlay-build-export-validation.json)
records1544 TypeScript tests plus9 theme checks, whole-mobile TypeScript and all
three platform exports. The [installed native binary receipt](../artifacts/native-web-ui-20261029/assistant-overlay-native-binary-verification.json)
records successful iOS and ARM64 Android Debug builds with Clipboard, matching
compiled/installed binaries and deep iOS signature validation. The
[ABI check](../artifacts/native-web-ui-20261029/assistant-overlay-ios-abi.json)
checks17 ARM64 binaries and1323 strong inter-Expo imports with zero missing symbols.
Print retains the supported selective build-from-source correction; Razorpay3 and
SQLCipher remain installed. These clients require Metro and are not standalone
store releases.

The [shared split review](../artifacts/native-web-ui-20261029/assistant-ipad-split-source-review.json)
and [body/pane review](../artifacts/native-web-ui-20261029/assistant-body-source-review/tablet-pane-body-review.json)
cover one retained Assistant over or beside the actual mounted workspace,
source-return identity, scoped operation leases and exact dirty/busy exit guards.
iPad expansion keeps both panes usable; app Back/source links follow ordinary app
chronology while the chat stays open. Mode change and rotation retain the editor
and current operation lease; actual app navigation invalidates prepared effects.
Phones retain full-screen expansion. Shared JS Glass navigation replaces the previous native-tab shim and generated
Assistant tab images while retaining domain native stacks. Workspace reselect
uses the existing shared removed-editor guards. Pro changes no longer remount the
tab tree and guard only affected Assistant state. Hidden retained Assistant motion
pauses through its own activity context. The
[bounded parity reconciliation](../artifacts/native-web-ui-20261029/assistant-ipad-split-parity-reconciliation.json)
records1354 watched source/style/build inputs with zero drift; all 29 groups and78
capabilities remain implemented-unverified. Existing acceptance references remain;
the bounded rendered receipt adds web/iOS/visual evidence without changing statuses.

The owner cleared the protected Attendance draft before the earlier update. Latest
installs preserve app data; no Attendance draft was opened or changed in this
Assistant integration. Browser checks verify the actual retained workspace backdrop,
full335-character latest-answer copy, lossless draft collapse/close/reopen, a
full-screen conversation without workspace chrome, and source navigation with
Back to the same retained Assistant. Bounded native layout/keyboard/clipboard
checks have their own [rendered receipt](../artifacts/native-web-ui-20261029/assistant-overlay-rendered-acceptance.json);
they do not prove whole-domain parity. Landscape iPad split checks cover usable app
tabs/filters, ordinary app Back, source and repeated same-source navigation, and
native Copy feedback while the retained conversation remains visible.
The current iPad [portrait split](../artifacts/native-web-ui-20261029/assistant-ipad-split-portrait-final.png)
and [software-keyboard check](../artifacts/native-web-ui-20261029/assistant-ipad-split-portrait-keyboard.png)
show the actual Today/app pane with navigation beneath it and the chat composer
above the keyboard. A temporary unsent question survives app navigation to All
work, the Waiting filter, collapse/re-expansion and landscape rotation. The native
Pro-off flow also checks the Assistant draft guard: Keep editing preserves the
question, enabled preference and split; explicitly discarding only the test
question turns Pro off and removes chat and its navigation action. Restoring Pro
restores the action and original conversation with an empty composer and disabled
Send. No unrelated draft was discarded.

Current iPhone [compact](../artifacts/native-web-ui-20261029/assistant-iphone-shared-host-compact.png)
and [software-keyboard](../artifacts/native-web-ui-20261029/assistant-iphone-shared-host-keyboard.png)
checks cover the actual Today backdrop, dark Glass composer, full-screen expansion
without workspace chrome, and an unsent question retained through collapse. Only
the test question was cleared, leaving Send disabled. These checks used no extra
provider question or domain write; the iPad account Pro preference was restored.
Final Android regression after the shared-host change remains pending. Narrow
iPad multitasking, floating/physical keyboards, VoiceOver/Dynamic Type, negative
Simulation isolation and broader action/interruption/relaunch recovery remain open.

Android is authenticated after the cold GLES workaround. Its bounded
[authenticated receipt](../artifacts/native-web-ui-20261029/migration204-android-native-acceptance.json)
covers Today,18 Areas, Attendance choices and49 registers. The earlier emulator
crash and sign-in input failures remain historical diagnostics. Earlier checks
before the latest split/shared-host change render the singleton bubble over Today,
expand without bottom navigation, and position its composer above the actual
keyboard; native Copy was checked by pasting the answer into a temporary unsent
test question and then explicitly
discarding only that draft. No extra provider question or domain write was sent.
Final shared-host Android emulator regression and complete Android domain
interaction remain open. Physical hardware remains an untested limit, not a
retirement prerequisite. The emulator is already docked in Android Studio;
CUA returns `noWindowsAvailable` despite a fresh binding, Raise and session reset,
so final gesture acceptance is blocked by UI control, not a pending docking step.

The current [native guide](../mobile/README.md) owns build/run commands and the
[parity map](../mobile/PARITY.md) owns per-screen implemented and missing behavior.
Web data updates can appear through shared APIs; web layout changes do not
automatically alter the native bundle. OTA/store release is not established by a
Hermes export, development signature or downloaded APK.

Latest recorded iPhone/iPad simulator evidence covers compact workspace/navigation,
Light/Dark, exact Attendance reads and scoped private Live/Simulation submissions,
campus hierarchy/interiors and bounded Insights reads. Original Assistant artwork
and paired palettes have separate render/export receipts. Release203 repaired the
assigned-Insights eligibility mismatch; [bounded browser checks](../artifacts/native-web-ui-20261029/migration204-web-insights-acceptance.json)
cover permitted personal/institution reads. Other roles, populated trend graphics,
negative isolation and full device acceptance remain open.

Browser/simulator/emulator permissions, files/share, accessible focus/text and
broader domain interaction remain acceptance work. Physical camera/device
permissions, physical keyboards and hardware-only behavior remain untested
limitations rather than old-web retirement prerequisites. Fresh
amber/family Insights and native planned-people motion are not accepted by the
latest relevant checkpoint. Preserve domain-specific exact-command journals;
no general offline mutation queue or universal cross-launch retry is implied.

### Current universal UI work

The29October native/shared presentation pass uses saved loaded web references at
402×874 in [`artifacts/native-web-ui-20261029/`](../artifacts/native-web-ui-20261029/).
Opening-workspace/session-checking captures are rejected evidence. Source checks
are separate from fresh device screenshots and complete active-flow acceptance.

Calendar source checks: `cd mobile && node node_modules/tsx/dist/cli.mjs --test
test/native-calendar.test.ts test/schedule-access.test.ts` passed28 source/date/
access cases. They cover civil dates/DST, cancellations, independent contributions,
exact learner scope, incomplete/denied sources, bounded cursors and focus-gated
source sheets. Direct mobile TypeScript passed at that source checkpoint; no
Calendar UI, browser, Android or amber acceptance was claimed. The chosen approach
ports the current important-date source model, keeps Timetable separate, and uses
native date selection plus a real browser date input; the installed community
picker's web implementation renders no control. Current gaps remain in the
[parity map](../mobile/PARITY.md). Research: [Apple pickers](https://developer.apple.com/design/human-interface-guidelines/pickers),
[UIDatePicker](https://developer.apple.com/documentation/uikit/uidatepicker).

The current universal UI pass has a passing direct mobile TypeScript check.
Focused source selections passed People/Simulation (43), common workflow/recovery/
Resources/Facilities (30), and Communications/Learning/Event policy (49); these
selections overlap and must not be added as a suite total. They do not establish
screen-by-screen visual, keyboard, Android, or Live/Simulation mutation acceptance.
The old web source is frozen for reference/rollback; new features and fixes stay
in the universal frontend. The bounded active-port source audit and its identified
ports are now complete as indexed above; functional cutover review remains open.

Current More owner source port: `MorePoliciesScreen`, `TeachingFeedbackScreen` and
`OrganizationVerificationScreen` implement the reachable published-policy,
teaching-check-in and existing-campus verification flows. They use the exact
actor/campus/world manifest contribution; no title-based portal or legacy screen
was copied. Policies retain the publication ID/revision for informational attention
and validate the explicit acknowledgement's actor/campus/version receipt.
Teaching feedback retains coordination/respond capabilities, current owner
eligibility, exact parameter sets, protected release thresholds, comparable closed
rounds and explicit demo labels. Its labelled charts, sort/count disclosures and
support suggestions do not expose individual responses. Entry fades and native
sheets respect the shared Reduce Motion preference. Verification checks the exact
workspace and resubmission revision, and remains an explicit Live-only function
before any onboarding read/write in Simulation. The current registration-reference
flow has no file-upload contract; none was invented.

More source verification: direct mobile TypeScript passed. `cd mobile && node
node_modules/tsx/dist/cli.mjs --test test/policy-attention.test.ts
test/more-action.test.ts test/teaching-feedback.test.ts
test/organization-verification.test.ts` passed15 guard/privacy/recovery cases.
Private write intent is persisted through the shared chunked native/encrypted
browser storage before dispatch, partitions account/campus/world/server and
retains accepted-but-unrefreshed outcomes. The current feedback-create and new
verification-claim APIs provide no idempotency key or correlated replay receipt;
an unknown creation remains inspect-only and is never matched by similar names
or automatically sent again. Exact-ID accepted creation, existing-review revision
recovery, idempotent feedback closure and one-response-per-account recovery retain
their owning contracts. This is a specific owner API limit, not a complete
cross-launch retry claim. Policies' owning endpoint already deduplicates by
version/account, so its unchanged acknowledgement can be checked or retried.

These are source/test results only. Root routing integration, authenticated
browser/iPhone/iPad/Android actions, actual Live/Simulation isolation, unknown-reply
UI and visual/keyboard/screen-reader acceptance remain separate gates. No runtime,
session, campus data, world, backend or web retirement operation was performed by
this source port.

Universal journal storage has 19 focused passing tests: seven encrypted browser
journal cases, seven browser Attendance draft cases and the five existing draft
policy cases. They use fake-indexeddb and actual Node WebCrypto, covering exact
reload, scope isolation, ciphertext substitution/corruption, missing keys, denied
storage, concurrent initial keys, post-request transaction abort, retained chunk
manifests, ordered writes/deletion and unchanged Attendance command bodies.
Native storage imports now delegate through the SecureStore pass-through; native
SQLCipher remains enabled. No browser UI, existing account/draft, backend data or
normal-world operation was used by these tests. Run from `mobile/`:
`node node_modules/tsx/dist/cli.mjs --test test/device-storage-browser.test.ts test/attendance-draft-browser.test.ts test/attendance-draft.test.ts`.
Browser device-lock semantics, private-mode/quota/eviction and full cookie-auth
reload acceptance remain unverified. The [parity map](../mobile/PARITY.md#universal-device-storage)
records this storage boundary and the active workflow gaps.

Browser private-file and temporal adapters pass 15 focused cases: seven real
File/Blob selection, scoped encrypted staging, corruption/denial, signature/size,
camera-byte normalization, named multipart and MIME-preserving preview cases;
four bounded cookie-transport download/context/omitted-source/cleanup cases; and
four civil-date/local-time/min-max/DST cases. Native upload and leave-journal
regressions passed in the same targeted selection (31 total, overlapping the full
suite). Native filesystem staging and Expo multipart behavior remain unchanged.
These tests use local File/Blob APIs, fake-indexeddb and Node WebCrypto; they do
not open a file dialog, camera, browser UI or contact a domain endpoint.

At this source checkpoint, `cd mobile && node node_modules/tsx/dist/cli.mjs --test
test/*.test.ts` passed **477/477**, and direct mobile `tsc --noEmit` passed. Exact
logs are in [the UI artifact directory](../artifacts/native-web-ui-20261029/):
`universal-files-source-tests.log`, `browser-file-temporal-tests.log` and
`universal-files-typecheck.log`. Actual browser permissions, download presentation,
quota/eviction and interrupted upload/reload recovery remain runtime checks.
Physical-device permissions remain an untested hardware limit, not an old-web
retirement prerequisite. See the
[platform file/input boundary](../mobile/PARITY.md#universal-private-files-and-temporal-inputs).

The Account/Connected apps source port passes **22 focused cases** across
`test/account-capabilities.test.ts`, `test/account-command.test.ts` and
`test/account-calendar.test.ts`. They cover real nested actor/server cache keys,
memory with Pro off and Simulation withholding, exact relationship selection,
malformed wire values, unchanged memory source fingerprints, one-time provider/feed
URL restrictions, stale/consumed/expired link suppression, civil-date exports,
isolated previews, lost responses without replay and acknowledged read-only recovery.
At this checkpoint the complete direct Node selection passed **514/514**, and direct
mobile TypeScript passed. Logs are in
[the existing UI artifact directory](../artifacts/native-web-ui-20261029/):
`account-source-tests.log`, `account-capabilities-tests.log` and
`account-capabilities-typecheck.log`. Source checks performed no UI/session/domain
operations. Calendar/channel providers, copy/share, installed simulator/emulator
apps, screen-by-screen Light/Dark/amber layout and actual Live/Simulation checks
remain open. Physical-device permissions remain an untested hardware limit,
excluded from old-web retirement prerequisites. The old web is frozen for
reference/rollback. Current API receipt/race and
secret-handling limits are in the
[Account boundary](../mobile/PARITY.md#account-preferences-and-connections).

The canonical Reports source port has **23 passing focused tests** in
`mobile/test/academic-report-policy.test.ts`, `academic-report-command.test.ts`,
`published-marksheet.test.ts` and `report-attention.test.ts`. They check exact
manifest learner scope and publication identity; grading band and source mappings;
revision/source-chain matching; encrypted preparation before dispatch; original
key/body/revision replay across relaunch; accepted read-only refresh recovery;
scope changes and uncertain refusals; escaped, source-backed marksheets with
historical classes and honest withheld/absent/incomplete outcomes; and exact
foreground-opening proofs. These are local source tests and performed no
session, browser, domain or ordinary account/draft mutations.

`ReportsScreen.tsx` ports current progress and remarks routes through the owning
APIs. Runtime browser/iPhone/iPad/Android, Dark/amber, keyboard/accessibility,
independent-review authorization, actual Live/Simulation writes and interrupted
print/recovery tours remain **pending**. Expo Print
is present in the rebuilt iPhone/iPad client and Android Debug APK; actual print
and share controls still require device acceptance.
The current API lacks a typed absent-receipt proof for a retained grading409 or
refusal after uncertainty; this remains blocked rather than presenting matching
current state as an accepted command. Private marksheets are not recorded in
workspace artifacts. Native PDF sharing cleans its app-private cache file in
`finally`; crash-orphan cleanup and OS print-dialog behavior still require device
verification. See the current [Reports boundary](../mobile/PARITY.md) for scope,
source ownership and the retirement gate.

The Restricted Care universal source port has **31 passing focused tests** in
`mobile/test/care-native.test.ts` and `mobile/test/care-command.test.ts`. They cover
the actual separate case/access wire shape, exact campus/case routing, malformed
values, intake-only privacy, Simulation body omission and no device-clock fallback,
current student/owner eligibility, reporting/closure/revision rules and exact
visible-case attention. Command tests check strict opaque-only durable metadata,
original intake identity and unchanged-key/body retries, reload without callable
private bytes, typed refusal versus later generic access denial, pending/failed
confirmation withdrawing retry, corrupt/denied storage, accepted refresh/clear
failure and handover recovery without the former owner's case access.

Logs are in [the existing UI artifact directory](../artifacts/native-web-ui-20261029/):
`care-focused-tests.log` and `final-mobile-tests.log`. The latest full direct source
selection passed **744/744**, and the final TypeScript check passed after the shared
navigation work settled. The earlier `care-typecheck-navigation-pending.log` is
superseded by `final-typecheck.log`.
These are local source checks with no UI, session, ordinary account/draft or domain
operations, and no protected narrative was captured in artifacts.

`CareScreen.tsx` is the new source entry for current assigned-case, intake, handling,
team and metadata-only owner-recovery modes. The MessageReports owner remains
separate. Browser/iPhone/iPad/Android rendering, keyboard/accessibility, emergency
dialer, current access changes, actual Live and isolated Simulation mutations,
relaunch/storage loss and institution legal/operating review remain **pending**.
The existing web remains retained. Protected drafts/callable retries are session
memory only; full restart offers exact receipt checks rather than offline narrative
recovery. Team assignment APIs lack command receipts and permit only current-state
inspection after uncertainty. See the [Care privacy and recovery boundary](../mobile/PARITY.md#restricted-care-privacy-and-recovery).

<a id="aaranya"></a>

## Aaranya development tour

Use the current owner-provided preview, choose **Aaranya Institute of Technology**,
and use the private `.runtime/iiita-campus/Aaranya-campus-logins.txt` owner sheet.
Do not copy passwords or session material into documentation/artifacts. Use
separate browser profiles or sign out when changing accounts. Old Quick Tunnel
addresses and old IIITA-branded login guides are not current entry instructions.

Aaranya is fictional. Its natural names, campus plans, timetables, grades, finances,
visits and operations do not assert an actual institute's staffing, authority,
attendance, payments or endorsement. Public-source geography/curriculum has explicit
provenance and uncertainty. Earlier publications and captured worlds may preserve
old labels; never rewrite history merely to improve a demo.

| Person | Useful first journey |
| --- | --- |
| Devika Raman, director | More → Campus setup for structure and actual authority; Areas → Calendar for public-date publication/correction; Virtual campus for reviewed editing/publication. |
| Aditi Vyas, student | Work for exact assignments/room offers; own Fees, Reports and Departure; Calendar defaults to applicable My calendar. No management grant follows from the demo account. |
| Aditi Menon, faculty | Timetable, teaching preparation, assessment/review work and Staff work → My leave. |
| Sanjay Nair, Facilities | Repairs and exact existing borrowing responsibility; progress and campus verification are separate. |
| Ram Pratap Singh, guard | In & Out and Main gate Timetable duty; public Calendar dates do not grant academic access. |
| Meera Kulkarni, warden | Accommodation, exact room offer and current coordinator/recorder scope. Acceptance does not record a move or issue a key. |
| Nandita Joseph, Dining | Published date/service, menu, responsible preparation issue and truthful unknown served counts. |
| Farah Siddiqui, librarian | Resources & borrowing; individual copies and a new controlled loan, not somebody else's private custody action. |
| Suresh Iyer, finance clerk | Prepared fee ledger and authorized correction paths; software access does not supply an institutional mandate. |

For a complete constructed teaching week, inspect **2–8 November 2026**. Semester I
is active; later semesters/plans are not future enrollment or publication. The
**9–11 November** break suppresses teaching. Expected activity is a plan, not tracked
occupancy; recorded scan signals remain distinct. Campus capacities/interiors and
illustrated people are test arrangements, not surveyed/safeguarding conclusions.

<a id="calendar"></a>

The full-year Calendar has 56 published information dates for July 2026–June 2027;
19 link to actual Aaranya Semester I/II records. Four optional Events, two scheduled
nonphysical Assessments, six Dining weeks and three dated Dining changes provide
connected source-owned examples. They add no presence, marks, payment, meal count
or movement observation. Try:

- November List paging versus month navigation; Month → 9 November for the break
  and cancelled lunch, and 14 November for the later Aravali dinner.
- Search November for `research`; the 6 November clinic's accepted time is 17:00–19:00.
- January: an ongoing break through 3 January and 4 January Semester II information;
  March: cross-month programme dates and wrapping long titles.
- Student, faculty, Facilities and director visibility; only actual publication
  authority should expose Add/Correct/Cancel. Routine sessions stay in Timetable,
  menus in Dining and addressed actions in Work. Calendar is not a duplicate inbox.

The leave pilot uses explicitly fictional, self-attested review authority through
31 December 2026, not a generic founder exception. An approved 27 October absence has
accepted cover. Do not reapply over that absence; choose another date with published
work in a fresh owned Simulation. Staff working calendars/half-day boundaries and
genuine first-campus authority adoption remain incomplete.

For researched curriculum/geography, inspect the exact catalogs and independent
reviews in [IIITA source artifacts](../artifacts/iiita-campus-20261025/). Seven IT
and two ECE tracks use 2026 documents; QIT has 2026 programme evidence; BI/BAE linked
curricula are 2023–24; DSA is a historical 2022 reference, not a verified 2026 intake.
QIT row hours differ from its printed total; elective banks are choices. BH4,
GH1–GH3 placement, BH5 association and hostel-annex boundaries need confirmation.
Preserve [OpenStreetMap contributor/ODbL attribution](https://www.openstreetmap.org/copyright).

<a id="dining"></a>
<a id="visits"></a>

## Research basis

The archived research is dated published-source review, not field observation,
legal approval, provider certification or evidence that one workflow is universal.
Current owning contracts retain the applicable decisions:

- [Dining](blueprint/CAMPUS_DINING_AND_SERVICE.md) and
  [external coexistence](blueprint/EXTERNAL_SYSTEM_COEXISTENCE.md): distinguish
  institution oversight, operator/service, menu/time, estimated demand, actual
  service and finance. Walk-in, residence, school meals and external-provider
  ownership need different optional controls. Validate the real service shift,
  shortage/correction path, phone-free operation, privacy and provider API/export
  contract before widening automation. [FSSAI's campus checklist](https://eatrightindia.gov.in/EatRightCampus/checkLists)
  and [UCL catered-hall information](https://www.ucl.ac.uk/study/accommodation/current-residents/food-halls)
  were examples, not imported platform defaults.
- [Visits](blueprint/VISIT_ARRANGEMENTS.md) and
  [external repair work](blueprint/FACILITIES_REPAIRS.md#external-technician-work): one canonical
  person, source engagement, optional visit, exact participation, separately dated
  service/access authority and independent observations/obligations. No Visitor
  portal, universal staff host, account per child or inferred all-campus access.
  [IIT Hyderabad visitor information](https://www.iith.ac.in/faqs-visit-iith/),
  [ETH guest regulations](https://ethz.ch/staffnet/en/employment-and-work/guests/guest-regulations.html)
  and [Oxford visiting-academic guidance](https://www.ox.ac.uk/research/collaborate-with-us/visiting-academics-and-visiting-researchers)
  illustrate variation, including remote work.
- [Campus scenes](blueprint/CAMPUS_VISUAL_SCENES.md): image output remains an
  untrusted reviewable proposal. [Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output)
  helps parseability, not truth; [check answers](https://design-system.service.gov.uk/patterns/check-answers/)
  informs bulk review. Manual tracing remains usable. Furniture is illustration,
  not inventory; inferred doors are not approved access/evacuation routes.

## Remaining acceptance

Carry these forward explicitly; archiving old reports does not resolve them:

- Whole-platform Simulation capability evidence, full 22-story convergence,
  production-size first-open/performance, hosted CI/provider operation and real
  institutional acceptance. The 29 October pool fix does not erase observed cold
  latency or certify every domain.
- Calendar's direct personal fee/assignment deadline feeds and a linked-family
  Aaranya browser journey; current public notices are not private obligations.
- Current-source review of unresolved audit findings, including published Event
  amendments and scheduled physical-exam changes; do not infer closure from
  unrelated native editors or cancellation/replacement.
- Visitor public/anonymous discovery/intake, recurring itineraries, actual
  room/entry/service entitlements, movement correction/retraction, older-history
  paging and sensitive-document retention execution. Real mailbox delivery is
  not established by a synthetic transport; legacy role invitations were not all
  upgraded by the neutral-member proof slice.
- Provider synchronization/payment reconciliation, physical observations and
  field-validated Dining/repair procedures. A reference link is not a connector;
  independently owned app/ERP facts must retain one writer and explicit freshness.
- Functional acceptance of the implemented universal ports, including
  browser/simulator/emulator workflows, authenticated Android, accessibility and
  data/history/recovery. The bounded source-port audit is complete; the camera
  lifecycle findings above still need exact corrected-owner/reviewer closure.
  Broader physical-phone/tablet workflow coverage is unverified and not a retirement prerequisite; hardware-only limits and store/distribution readiness remain
  separate from the owner's old-web retirement decision.

Before closing any item, inspect its current owning code/contract, reproduce the
actual case and add proportionate release-bound evidence. Do not recreate one
dated narrative file per small patch; update this index/active delivery plan and
store machine receipts/screenshots with the owning artifact instead.

## 20 December 2026 — three-reviewer web acceptance fixes

Reproduced and corrected account-scoped onboarding drafts, viewport changes,
workspace switching, blank campus canvas placement and save, repair routing,
authentication navigation, calendar/plan content clearance, notification row
clipping and Work tab count alignment. Added calendar-aware event publication,
actor-scoped completed attendance and accommodation receipts, and canonical
academic class labels. A release-candidate check detected that engineering
programme calendars without legacy class sections could leave principal Insights
with an empty period chooser. Institution-level choices now include those active
periods, while campus-level queries retain exact class scope. Class-based metrics
remain empty when the relevant class records do not exist.

Audit evidence is in [artifacts/reviewer-fixes](../artifacts/reviewer-fixes),
including the [coverage ledger](../artifacts/reviewer-fixes/coverage.json),
[browser onboarding](../artifacts/reviewer-fixes/onboarding-browser.json),
[map save](../artifacts/reviewer-fixes/map-save-roundtrip.json),
[Work responsive checks](../artifacts/reviewer-fixes/work-tabs-713.json),
[PostgreSQL analytics regressions](../artifacts/reviewer-fixes/analytics-714.log)
and [sales live authentication and Insights](../artifacts/reviewer-fixes/sales-714-live-native-receipt.json).
The 2,484 mobile tests, 626 fast backend tests, 18 isolated PostgreSQL analytics
regressions and targeted event/attendance/accommodation acceptance passed.
The legacy seeded event suite encountered an existing published-event location
fixture guard; the independent whole-campus event HTTP publication passed.
Original transient workspace and departure gateway failures, interrupted
onboarding request and historical stale metrics were not reproduced under their
original conditions. The representative browser audit does not independently
certify every minor formatting observation. Existing permission boundaries for
company administration, the parked assistant and the disabled public sample
remain intentional.

Sales release `5c2b45e3c254bd8db627789d9254e83b050e8967` was promoted to 100%
traffic after no-traffic candidate checks for all three demo owners. The live
web and native API sessions, workspace reads, Insights reads and logout passed;
the production sales endpoint also passed icon, manifest and readiness checks.
Customer release `ae598c5ad802b804d88a2d161f23484c195ab3a9` passed the
[deployment workflow](https://github.com/EduveraIITA/Eduvera/actions/runs/50652085061)
and the exact live release, readiness, manifest and icon checks at
`app2.thatcampus.com`. Local development also returned 200 on port 8082.

## 21 December 2026 — remaining three-reviewer findings

The [finding-by-finding closure ledger](../artifacts/reviewer-fixes/remaining/closure-ledger.json)
records 34 groups of findings and the corresponding browser, integration,
source-regression and prior release evidence. The original local workspace
failure was traced to PostgreSQL SQLSTATE 40P01. The read now retries a fresh
transaction with bounded attempts and unchanged membership checks. Departure
loads its workspace with one consistent database transaction instead of eleven
concurrent acquisitions. The original gateway 502 cause was unavailable in the
retained logs; a browser-injected 502 verified recovery. Two interrupted profile
reads after registration were recovered through the actual Try again action
without replaying registration or losing account identity.

The Insights freshness regression now verifies the same principal period before
and after recorded attendance and published assessment results. Canonical class
labels and examiner names, duplicate affiliations, timezone and observation
formatting, account display, form controls, disclosure navigation and public
entry surfaces were corrected. The event seed now creates sessions before
publication and passes a repeat seed and the previously blocked legacy suite.

The final source passed 2,487 mobile tests, 626 fast backend tests, 65 PostgreSQL
domain tests, 11 legacy campus-event tests, five compiled assessment HTTP tests,
53 customer authentication tests, and 54 visual browser checks across light and
dark, 375 × 812 and 1280 × 800. Additional direct browser checks verified
interrupted registration, failed workspace and departure requests, empty saves,
academic terminology setup, and immediate disclosure selection. Local API and
web readiness were checked again. The evidence is under
[remaining reviewer acceptance](../artifacts/reviewer-fixes/remaining/).

The parked assistant, disabled public sample, restricted company console, and
responsibility-composed application are documented product boundaries. Profile
now links to available areas, and demonstration roles use their existing
separate account selections. The browser audit exercises representative routes;
the ledger records the exact evidence for individual findings.

The no-traffic sales candidate passed all 33 role-account selections, exact
workspace identity and logout, using paced requests after the configured ten
logins per minute limit responded as designed. Its web/native owner sessions
and Insights were also checked on all three campuses after moving 100% traffic
to `thatcampus-sales-demo-verified-ab77fc4dfd6d` (source
`ab77fc4dfd6de8c0485c898d766b2ed03cf0bed1`, build
`0f55a9c9-714d-4db9-b861-7e83bbd38f7a`). The live host passed twelve release,
readiness, route and install-asset checks.

The first customer integration gate identified two tests expecting the old
`Class 7A` and `Class 7B` formatting. Their historical-context and isolation
assertions were preserved and the five label expectations aligned with the
canonical `Class 7 A` / `Class 7 B` format. All five history integration cases
passed locally including the isolated copy-on-write case, and the source
conformance lock was refreshed and verified before the next deployment run.

Customer release `bf7edab558d620c3f3ab68e0f7472e91cfd267b8` passed the complete
[deployment workflow](https://github.com/EduveraIITA/Eduvera/actions/runs/50675192911),
including identity, role revocation, isolated-world regression, universal
application and release gates, and the immutable candidate promotion. The
public host returned this exact SHA and passed ten live checks. Local API and
web returned 200 after compiling the final source. The live receipt and CI
recovery evidence are linked in the closure ledger.

## Implementation completeness audit — eight-phase work

The active [acceptance ledger](../artifacts/implementation-completeness/ledger.json)
records the eight agreed phases, each finding, status, and exact evidence. The
owner requires all mutations to retain the canonical domain and DT Core command,
authority, event and outcome paths. The Assistant and new Simulation product
work remain deferred. Existing isolation and source conformance remain release
gates.

Phase 1 corrected the planning journal's terminal 409 recovery and unpublished
activity discard using the existing Core command and retained revision. The
actual browser verified a conflicting publication, recovery without losing the
plan, discard, and a separate published plan retained. The original audit term
starts after its review date, so Insights distinguishes upcoming teaching
periods from missing setup and discovers teaching-staff periods within assigned
scope. Resource due-date change uses a validated single action and preserves the
custody history. Informational campus events may publish with an empty learner
audience when no consent, payment, or attendance obligations are created. The
owner retains ordinary audience validation for tracked events. Browser-injected
visitor approvals 502 recovered through bounded read retry; the retained API
logs did not establish the original gateway cause. Staff, Gate Control and
Repairs entry links redirect to their existing authorized domains. Transport
setup preselects an unambiguous route and collector and explains missing
prerequisites. Academic year preparation deliberately retains inactive terms;
the direct activation action was followed and saved through its existing editor.

Phase 1 evidence includes 2,489 mobile tests, 23 activity, 19 analytics, two event,
55 transport/gate/year and 17 resource integration cases, plus the authenticated
browser captures and exact recovery receipts in the ledger. The source
conformance lock was reviewed and refreshed. No product release is declared
until all eight phases pass the final acceptance and deployment gate.

Phase 2 added source-owned People directory filters, guardian labels, recorded
learner profile metadata, conservative archive of unused identities and an
archived directory. Linked people retain their owning exit workflows. A policy
family and draft can be created together using an exactly replayable Governance
DT Core command; existing review and publishing rules remain. Staff leave and
Finance delegation are accessible directly, with explicit document and holder
proof retained. Finance adoption uses a single submission after attestation.
Recipient-specific join links contain only the email address; the existing
one-time code remains required. Organization links open the saved People group
or staff work profile. Fees is selectable through the existing onboarding
readiness and first-use flow.

Verification includes 57 passing PostgreSQL integration cases (two previously
skipped), a final 10-case Governance run, 2,490 passing mobile tests and 38
targeted reruns. Authenticated mobile-size browser evidence covers directory
filtering, archived identity, custom policy creation and editing, fee onboarding,
copying a recipient link and opening it in a separate browser session without
credentials, and navigation from an organization node to its canonical group.
The ledger retains source and evidence paths. Independent review and current
decision authority remain required where specified by the owning workflows.

Phase 3 added published weekly schedules with desktop columns and mobile day
groups, Calendar day/week and optional source-owned sessions, and scoped ICS.
The class attendance report uses dated recorded statuses, with PDF/CSV and
printable paper register. Assessment cycles can be corrected before use or
archived after completion using exact Core receipts. Draft details bind the
chosen policy snapshot, future scheduled nonphysical assessments can be
rescheduled and cancelled, and imported marks retain the existing result
register command. Published reports and transcripts download real PDF packets
from the authorized release projections and can be revised through the existing
scheme release workflow. Historical published records retain their audit trail.

Verification includes 2,491 mobile tests, 15 passing isolated PostgreSQL
integration cases (two previously scoped skips), authenticated mobile and desktop
week/Calendar screenshots with an actual ICS download, a browser cycle edit and
archive, PDF generation and visual inspection. During browser review, fixed role
selection for the session reader, the assessment landing query, and mobile
weekly layout. Evidence is in `artifacts/implementation-completeness/phase3`.
The final cross-role and release gates remain pending.

Phase 4 restored authorized first-use discovery for the existing Conversations
and Announcements owners. A real admin and recipient browser exchange verified
direct messages, group creation and messages, notice publish, Work discovery
and acknowledgement. The notice receipt remains the owner of completion.
Dates use current institution geography. Seven optional routine categories are
independently selectable; required work and safety remain visible. The existing
bounded delivery worker handles opt-in verified-email prompts and configured
standard Web Push subscriptions, with generic content and current-source checks.
The native client exposes its actual capability, and the installed web app
supports push when its browser and configured VAPID provider support it.
Push endpoint secrets are excluded from Simulation captures. Credentials
are never stored in version control. Live deployment must configure and
verify separate version-pinned VAPID keys for each service.
Evidence includes 74 passing isolated integration cases (six conditional
skips), an additional passing push-dispatch test with a mocked provider,
2,491 passing mobile tests, actual authenticated browser captures for both
message roles, announcement acknowledgement, and configured local channel
availability. External email and push delivery were exercised through controlled
provider integration tests; no customer or test-recipient message was sent
externally. Final service verification remains part of Phase 8.

### Implementation completeness phase 5 — Fees and Receipts

The existing Finance ledger and DT Core command gateway own reviewed recurring
structures, charge collections, confirmed counter receipts and ordinary refunds.
The direct record rejects duplicate references, own-account recording, open
payer-report verification and provider reconciliation. Existing payer access,
installment decisions and sandbox gateway remain source-owned. The overdue
filter uses canonical payment-plan projection before pagination. Exact authorized
invoice and receipt PDF downloads were captured and inspected. An unentitled
reader was denied with HTTP 404.

Evidence in the [phase 5 folder](../artifacts/implementation-completeness/phase5/)
includes 62 passing broader Finance integration cases, six conditional skips,
additional passing direct-counter and overdue regression cases, and 2,491 mobile
tests passing. The browser created a reviewed recurring collection and recorded
a received payment, opened and downloaded the exact receipt and invoice PDFs.
No external money movement was executed. Final deployment verification remains
in Phase 8.


### Implementation completeness phase 6 — campus operations

The existing Gate, Departure, Accommodation, Resources, Dining, Facilities
and restricted Care owners now support the recorded changes in the
[acceptance ledger](../artifacts/implementation-completeness/ledger.json).
All new operational writes use the current native owner and DT Core command
and event receipts. The room transfer is a transaction of existing movement
and allocation commands. The accommodation charge link opens ordinary
reviewed Finance authoring. No independent equipment, meal, repair, person
or payment ledger was introduced.

129 operations and authenticated HTTP integration tests passed with one
conditional skip. Route retirement and appended stops were additionally
verified. All 2,491 existing mobile tests passed after updating the mounted
fixtures for the new child controls. Nine synthetic mobile browser checks
passed, including an actual accepted condition check and verified reload;
screenshots and logs are in [Phase 6](../artifacts/implementation-completeness/phase6/).
Safeguarding search and case counts are limited to existing authorized
subjects and assigned cases. Closed evidence is retained.


### Implementation completeness phase 7 — Virtual Campus

Published map activity remains a projection of the same owning DT domains.
The Resources owner supplies actual availability without borrower or private
condition details. Accommodation supplies residential occupancy only within
current management authority, with exact room records and a clear distinction
between recorded occupancy and scheduled classroom load. The editor can suggest
walking links from drawn paths and nearby canonical entrances; suggestions
remain in an unreviewed draft until administrator review. The existing floor
plan source discovery, trace and editable review remain available.

57 integration cases passed with one conditional skip, and 30 additional
map HTTP/provider cases passed with four configured-world skips. A fresh disposable database also passed 24 interior source/admission/lifecycle cases with one configured-world skip. The mobile
suite passed 2,493 tests. Sixteen browser checks and the editor check
captured actual phone and desktop map views, live occupancy, the exact
Accommodation destination, interior floor navigation and an 87 metre
reviewed walking route. Evidence is in [Phase 7](../artifacts/implementation-completeness/phase7/).


### Implementation completeness phase 8 — final acceptance and deployment

All eight agreed phases and 46 acceptance findings are verified in the
[acceptance ledger](../artifacts/implementation-completeness/ledger.json).
The existing DT Core and domain authority boundaries remain the single operational
record path. The final customer release `e2cd750a8d6de893c06ccb3d1f3d762cdf9ed919`
passed [GitHub deployment 50698242716](https://github.com/EduveraIITA/Eduvera/actions/runs/50698242716)
and one-attempt migration `thatcampus-dt-migrate-qtl59`. CI exercised 371 actual
PostgreSQL cases in 67 suites with no skips or failures, 2,479 mobile tests, and
45 release and edge tests. The local sales/root suite passed 2,493 mobile tests;
626 backend fast checks and the focused new-domain suites passed. The additional
final isolated test run initially lacked its legacy Cambridge fixture; all 18
legacy fixture assertions subsequently passed after seeding only the disposable
local database. The existing customer lint baseline accepted 34 pre-existing
errors and introduced no new gate violations.

Sales release `06839dde3093020aa4cf6bbfab68bb9d3f9f1d07` was built and promoted
from an immutable candidate after an isolated database backup and migration. All
33 exact sales personas authenticated and loaded their own authorized workspace
and notification channels, then logged out. Five published campuses (including
all three engineering sites), owner domain reads, cookie sign-in, and native
Insights passed on the candidate. The corresponding live owner/Insights checks
and sixteen settled sales browser screenshots passed. Customer public login
was visually checked in dark phone and light desktop viewports. Both origins
serve the exact release at 100% traffic with live readiness, install assets
and version-pinned Web Push configuration verified. The first zero-traffic
sales candidate exposed a missing public worker route; it was corrected and
revalidated before either replacement candidate was promoted. Early map capture
was repeated after actual canvas settlement and the PIN rate limit was respected.

All final release receipts, role records, test counts, migration evidence and
rendered screens are in [Phase 8](../artifacts/implementation-completeness/phase8/).
Browser Push worker/provider configuration and mock dispatch passed. Native
platform push delivery remains deferred, and no external notification or
real payment was sent as part of acceptance. Existing safeguarding records and
provider boundaries remain protected. New Assistant and Simulation development
were explicitly excluded. Production customer personal-account writes and a new
physical iPhone installation were outside this release verification.

### Customer API reliability incident — 21 December 2026

The [incident evidence directory](../artifacts/implementation-completeness/incident-503/)
records the customer `app2.thatcampus.com` outage and successive remediation
attempts. The initial HTTP request sample contained 27 service-unavailable
responses in 113 requests. Workspace returned 503 for 12 of 13 observations,
with a median 84.1 seconds and a maximum 285.9 seconds. The four-client pool
had 241 acquisition failures, with up to ten queued readers and a 48-second
oldest lease. Notification dispatch processed an expensive nested authorization
query even when its external delivery audience was empty.

The first deployed remediation added empty-audience guards and bounded
read admission, serialized periodic maintenance, cached the existing visibility
and schedule predicates (migrations 398 and 399), used the existing planned
class schedule for expected-register analytics, and staged the Insights
supplemental read. The isolated predicate comparison covered 15,756
notification/event actor pairs and 657 fixture school-days with zero differences.
The first release `a28d3617aa182e28d3eeb2ba8733cd2507e36a2c` passed
[deployment 50746729464](https://github.com/EduveraIITA/Eduvera/actions/runs/50746729464)
and 396 PostgreSQL, 2,479 mobile and 45 release/edge tests. The temporary email
mitigation was reversed before the authenticated live checks. Term analytics
returned in 1.302 seconds, and 24 concurrent API reads and four rendered mobile
routes passed. Longer desktop checks subsequently reproduced the remaining
intermittent issue, including eight 5xx responses and another delayed workspace
read, so the first release was not accepted as the complete incident resolution.

The extended database diagnosis sampled a 28-second bell query and six
read-only visibility counts that each exceeded 12 seconds, including
JIT-off and forced-custom-plan diagnostics. Timeout stacks identified the
older typed-attention and chat authorization wrappers. Migration 400 caches
those scalar execution plans and indexes the existing text-form durable key
lookups and calendar attention event predicate. The original typed and current
visibility contracts retain their source predicates and default arguments.
Local verification compared 1,348 typed-attention/actor cases, 337 bell cases,
and 408 chat actor/action cases with zero differences. The chat comparison
fell from 460 to 82 milliseconds. A focused six-suite run passed 66 cases with
three environment-conditioned skips. The failed desktop synthetic session was
revoked by its precisely identified creation timestamp, last-seen time, actor
and browser identity after its HTTP logout was unavailable.

The next release `fb2e7dfccd273f9c2bf1789bbabcd2321a4e0ee5` passed
[deployment 50752359473](https://github.com/EduveraIITA/Eduvera/actions/runs/50752359473),
including migration `thatcampus-dt-migrate-dz8dl`, 396 PostgreSQL, 2,479 mobile
and 45 release/edge tests. Live readback confirmed all 12 newly cached functions
and three lookup indexes. Sixty-four parallel authenticated API reads passed
across eight waves, with no acquisition failures, and eight phone/desktop
screens settled. A further repeated desktop run exposed late Workspace 503s,
with a 44-second read followed by 76-second and failed reads. This extended
acceptance intentionally retained the failed browser and raw timings.

The subsequent diagnosis identified two minute-by-minute maintenance defects.
A read-only query returned 400 bounded overdue coordination candidates, all
400 already accepted in DT Core. The old loop issued a separate lookup for
each candidate every minute, even though it produced zero actionable work.
The new set-based predicate, owned by the existing DT Core coordination
contract, filters accepted events before the work limit and locks only selected
unprocessed rows. The exact eligible unaccepted live count was zero.
Meanwhile every minute the retention cleanup attempted to delete source events
referenced by restrictive foreign keys, rolled back the entire batch, then
repeated. Of 5,489 expired published rows, 1,467 were pinned and 4,022 were
eligible for deletion. The new cleanup selects unpinned rows using all 17
restrictive reference columns verified against the actual database catalogue.
It preserves source records and expired-event replay filtering, and runs after
the registered attendance/operational maintenance work through one scheduled
pass rather than competing for another pool lease. Actual isolated service
execution removed two expired disposable rows, preserved the pinned core
source, and suppressed a duplicate cleanup within the lease. The focused
coordination/worker suites passed 16 checks, and the real overdue reminder
regression passed after adding the two required legacy test actors to the
disposable database. The affected source and tests passed targeted lint.
The release gate additionally enforced the Core persistence boundary. The
retained Core event IDs are supplied by its existing coordination port; the
school event service owns the expiry operation and the domain foreign-key
checks. The targeted Core-boundary/worker suite passed 18 checks and all 626
fast cases passed with the final source. The exact isolated retention service
check passed again after this ownership correction.

**Current serving release and remaining acceptance gate.**
`3fd36ccdb94bb580a772fb181631d3e83261ced8` is deployed at 100% customer
traffic through [workflow 50759827551](https://github.com/EduveraIITA/Eduvera/actions/runs/50759827551),
migration job `thatcampus-dt-migrate-ws79f`, with email enabled. CI passed
396 PostgreSQL checks, 2,479 mobile checks, and 45 release/edge checks. The
live retention count fell from 4,022 removable expired rows to zero while
all 1,467 pinned records remained. No retention or scheduled-work failure
was logged for the new revision during the sampled period. The initial
native director check returned Workspace in 2.338 seconds and term analytics
in 1.389 seconds. All 32 authenticated reads across four concurrent-request
waves passed (p95 3.952 seconds), and all eight desktop/mobile route captures
settled. The final release still failed the longer sustained verification:
three API reads timed out at the 40-second client deadline and a second desktop
Today load reached the recovery UI. The serving log recorded HTTP 200 for
some abandoned client requests after up to 159.2 seconds; those responses are
not evidence of customer-visible success. The live PostgreSQL sample again
showed long-running bell/maintenance statements with no reported wait event.
The production Cloud SQL remains the shared-core `db-f1-micro` development
tier, under the existing owner capacity restriction. Dedicated production CPU
capacity, with its billing and shared-database restart implications, requires
the owner's approval and another sustained acceptance run. This incident is
therefore improved and software remediation deployed, but sustained reliability
is still an open acceptance gate.


### Customer incident: approved dedicated capacity and query ownership

On 21 December 2026, the owner approved and we completed the exact
`db-custom-1-3840` resize of the existing production Cloud SQL instance,
following successful on-demand backup 1797843828038. The connection budget
and application concurrency remain as configured. The previous release then
passed all 64 director/faculty sustained requests (p95 3.387s, max 3.802s)
and eight desktop/mobile browser route checks. Cloud Monitoring showed
memory utilization at 100% before the resize and approximately 32% afterward
in the sampled periods. The post-resize Cloud Run log sample had no HTTP 5xx.
Three enabled Cloud Monitoring incident policies now cover database resource
pressure, repeated customer service 5xx and sustained latency; no external
notification channel is configured.

The query ownership correction and content-free API route SQL telemetry
were pushed as customer source `ea34398306414e673cf499f38de84b7622487f61`.
Local targeted regression, fast suites, lint, types, conformance and release
checks passed. [Evidence, reproducible acceptance and outstanding release
checks](../artifacts/implementation-completeness/incident-503-dedicated-cpu/README.md)
are maintained together, with the [gated customer
deployment](https://github.com/EduveraIITA/Eduvera/actions/runs/50769126346).

The [customer release receipt](../artifacts/implementation-completeness/incident-503-dedicated-cpu/release/release.json)
confirms the new revision reached 100% traffic with candidate and public
smoke passing. A fresh 64-request sustained test passed (p95 3.639s, maximum
4.227s, zero errors, with both sessions revoked). The new route-attributed
counters recorded 262 SQL queries for a director Workspace and 271 for a
faculty Workspace, compared with older global window ranges of 301–302 and
277–310. The baseline includes incidental background work, so these are
observed improvements and not identical-instrumentation estimates.
The final desktop/mobile browser checks also passed Today, Work, Areas, and
Insights, with eight screenshots and logout HTTP 204. Source, deployment,
resource observations, monitoring definitions and the reusable acceptance
program are retained in the incident evidence folder.

## 21 December 2026 — DT Core Workspace and regional database resilience

The [reliability audit and acceptance evidence](../artifacts/implementation-completeness/workspace-reliability-ha/README.md) records the architecture, exact SQL telemetry, immutable customer deployment, alert delivery and controlled regional failover. Workspace full reads averaged 179.5 SQL executions (previous full mean 266.5); the navigation projection averaged 154.5, retaining Work and Areas parity. The new DT Core authority facts are request-bound and fenced before response; command authorization remains independently verified.

The customer release passed the gated CI and served 100% traffic. 192 concurrent requests at 4–16 inflight and another 64 post-failover returned valid 200s. A real Cloud SQL regional failover completed in 30.53 seconds; readiness and same-session reads reached three consecutive healthy waves within 52 seconds. The real failover email was received in the operations inbox. Both 393×852 and 1280×800 browser sessions loaded Today, Work, Areas and Insights after recovery. All acceptance sessions logged out.

## 22 December re-review verification

The [27-finding ledger](../artifacts/implementation-completeness/dec22-re-review/ledger.json) records the current review, source owners, retained policy constraints and verification evidence. The principal production failures in Dining and Resources were missing policies on event-maintained facts under the actual non-owner runtime role. Migration 419 preserves default-deny row security for other principals and limits receipt operations to read and append. The isolated role proof and regression tests exercise this distinction. Migration 420 permits descriptive guardian affiliations and migration 421 normalizes generated class labels.

The focused owner suites cover dining retained commands, loans, attendance, transport, academic planning, people, gate approval, accommodation, finance and staff leave. The isolated local fixture lacks the legacy CIS campus and future timetable needed by the older campus-events seed-dependent test. The event catalogue and other fixture-based event tests provide direct evidence for this change. Mobile and backend fast suites pass; responsive browser evidence is retained alongside the ledger. Assistant and Telegram availability, immutable source history, and documented delegation remain governed by their existing owner contracts.

The completed production deployment is release `c396c2f5756012b8d8a935dc11c7035a7d689b25`, [workflow 50909830897](https://github.com/EduveraIITA/Eduvera/actions/runs/50909830897). The complete CI run passed 636 fast backend tests, 120 focused backend tests, 398 isolated PostgreSQL cases with no skips, 2,512 universal application tests and 53 release guard tests. The lint gate contains 34 unchanged existing errors. All four deployed runtime roles confirmed the same release and readiness, and production migration logs confirmed 419–421. The public smoke check returned 200 for readiness and release, 404 HTML for the unknown browser route, and expected 401 for unauthenticated private API requests. Business mutations ran in the isolated synthetic demo, including the early attendance mark and actual CSV/PDF download.
