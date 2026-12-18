# Annual schedule planning

Accepted 8 October 2026 following the user's approval of the researched workflow.
This extends blueprint sections 3, 6–8; it does not replace the shared navigation.

## Contract

A recurring teaching period can name an active staff person without an app
login. That person is an expected participant for dated clash checks. The
appointment does not grant account access, teaching tools, notification
delivery or recording authority. Account-linked teaching and dated
substitutions retain their current checks. Older clients that omit the
person selection preserve it on the existing period where compatible.


- Academic terms and class structures belong to an academic year. Preparing a new
  year does not enroll learners, activate terms, or publish copied schedules.
- A recurring timetable is a dated, class/term-scoped draft. Published versions
  are immutable. Start dates and optional end dates are explicit; a bounded
  version expires back to the previously effective pattern.
- A later starting published version wins within its date range. Equal starting
  dates are rejected rather than resolved by creation order. One open draft per
  class/term applies to the recurring timetable. Supplemental class activities
  have their own drafts and scheduled occurrences. Only academic versions can
  replace a recurring timetable. Academic and activity publication check for
  clashes in both directions. A Daily Plan also checks its changed periods
  against published activities, Event duties and Examination commitments before
  committing, comparing their actual instants across campus dates. Simultaneous
  admin edits use revisions.
- Existing baselines are frozen before the first publication for that class/term.
  Past dates cannot be changed through the new publication flow.
- Effective schedule precedence: closure, published dated daily plan, applicable
  published recurring version, legacy baseline. Calendar events alone do not
  cancel lessons. Attendance and historical daily plans are never rewritten.
- Save is not publish. Publication rechecks tenant scope, active teachers, class,
  teacher and room overlaps on affected dates, then commits audit and outbox
  updates in the same transaction. A failed check leaves the draft unpublished.
- Reuse copies structure, not attendance, enrollments, holiday dates, or authority.
  Automatic generation is limited to predictable timings/copy operations; a full
  constraint solver is a later feature, not an implied capability.

## Experience

Updated by user decision, 14 October, and the later responsibility-composed
application contract: Timetable is the canonical recurring schedule workspace;
editing depends on current scoped authority, not a separate job-title portal.
Select a lesson to inspect/edit it in a sheet;
select free time to plan; review a class draft and its effective dates from the
same calendar. Academic settings keeps academic-year preparation, school dates
and coverage targets, without a second class-editor list. Old class-pattern
links redirect with their context. One-date changes retain the existing Daily
Plan workflow. Readers retain compact, appropriately scoped access. Campus
Calendar owns important dates and changes, not a second routine-session editor.

The planning list can narrow its selected week to an active branch. A linked
room in that branch qualifies a plan. A recurring academic plan with no
explicit lesson or activity location uses its class’s primary campus placement
during the intersection of the plan and selected date ranges. Unlinked
activities remain in All campuses. Filters retain the existing timetable
authority and apply before pagination and counts.

Class timetable, Teaching time targets and Daily Plan share the campus selector
for class choices. Recurring planning uses the institution date within the
selected term, or the nearest term boundary. Daily Plan uses its chosen date.
Each choice uses the canonical primary class placement for that date. All
campuses also shows unplaced classes. A linked class remains accessible in its
own authorized editor and indicates when it falls outside the chosen filter.
The selector does not change scheduling authority, teacher or room conflict
checks, or the institution-wide scope of academic years and closures.

The published activity agenda carries the campus selection from planning.
An occurrence with a linked room follows that room's campus. An academic
occurrence without a linked room follows its class's primary placement on the
occurrence date. The agenda applies the filter and counts after participant
or management access is established and before pagination. Other assigned
viewers receive branch choices derived from their authorized occurrences.
Teacher, learner and guardian timetables retain their own access and published
schedule sources. Their campus filters use the period's canonical room first
and the dated primary class placement when no room is recorded. The menu lists
campuses from the authorized periods in view. All campuses also shows periods
without a confirmed location. Teacher month and year totals use the selected
campus. Exact period and assignment links remain readable in their owning
scope, including when the period falls outside the filter.

## Calendar identity migration

Academic terms remain the authoritative period records. A legacy null calendar
reference denotes the institution calendar, whose stable identity is the
institution ID. A named calendar is owned by the same institution. Teaching,
grading and intake periods can share names and dates across their declared
scope. The additive migration preserves existing IDs, year spellings,
revisions, published references and command hashes. Default calendar uniqueness
keeps its original duplicate responses. Simulation preserves the logical names
of the copied uniqueness guards, including standalone partial indexes, so the
ordinary catalogue owner keeps the same durable duplicate refusal after capture.

Daily Plan resolves a class against teaching periods from its own calendar and
year. An applicable planning term selected on the class resolves an overlapping
legacy period. When no such choice resolves the overlap, the class stays visible
with an action to review it in Academic structure. Existing plans keep the
exact period stored on the plan. Academic Structure owns revisioned calendar,
period and class authoring. Effective campus, programme and offering calendar
assignments and dedicated intake and grading workflows have separate acceptance.

Recurring class timetable exposes named teaching calendars. Period choices
show the calendar, and changing the choice clears the previous class and
version. The class list, timetable and teaching targets use that exact teaching
calendar and year. The institution calendar remains the default for the
compatibility timetable. When there are
only named calendars and more than one candidate, recurring planning asks for a
period. Migration 357 validates the calendar of new and revised teaching targets
without rewriting prior targets.

Prepare academic year uses the existing schedule command and receipt. An omitted
calendar keeps the institution calendar and its existing year-reuse behavior.
With a named calendar, the editor offers source class years only from that
calendar and lets the administrator choose a source teaching period per new
term. The source pattern is the effective recurring timetable at the end of
the selected source period. Leaving the source blank copies class structure
without creating a draft for that term. The command rejects ambiguous saved
source-year keys and foreign or non-teaching source periods. It checks dates
against teaching periods within the chosen calendar and keeps other calendars
independent. The retained receipt binds the target year, calendar and source
period IDs in new-term date order. The existing review, publication and current
permission rules still apply to copied drafts.

## Campus term windows

Institution administrators can choose a term and active campus under
**Academic structure → Terms → Campus term windows**. Staff appointed to
**Manage campus term windows** edit their campus dates through **Areas →
Timetable → Campus rules**. A campus inherits the institution dates until an
authorized person reviews and saves a smaller window.
Returning to inheritance records a new revision. It leaves the shared term and
earlier decisions intact.

New recurring timetable drafts, saves and publications check the window against
the class's dated primary campus placement. When the class moves mid-plan, each
campus window applies to its own segment of dates. Unplaced dates inherit the
institution term. The planner shows a window for the class's primary campus at
the reference date. The server rechecks the entire requested range. If an
institution term edit shortens a saved campus window, the campus editor shows
the effective overlap. Administrators can apply those dates through the usual
review or restore inheritance. A disjoint override has no scheduling dates
until it is revised or reset. [PostgreSQL date
bounds](https://www.postgresql.org/docs/17/functions-conditional.html#FUNCTIONS-GREATEST-LEAST).

The recurring week and individual lesson editors can link a period to an active
campus room. The picker shows its campus, hierarchy and code. The descriptive
room label remains editable separately. Saving and publishing recheck the
linked campus’s term window for the period’s repeating weekday within the
reviewed dates, alongside the class’s timetable window. Pattern copy, academic
year reuse and saved-period edits preserve the link. An older save that omits
the room ID keeps the saved link for that exact period. Clearing a room is an
explicit choice. Publication compares physical rooms by their canonical IDs.
Periods with text-only locations retain the label comparison against other
text-only locations.

Migration 314 adds a tenant-qualified, append-only record with the exact request,
reviewed term revision and audit. The writer shares the timetable transaction
lock, so a review cannot race past final publication. Existing published
patterns remain in force until their normal planning owner changes them.

Daily Plan allows administrators to save and inspect drafts outside a campus
window. New, moved, and reinstated periods must fit the linked room's campus
window. Periods without a linked room use the class's primary campus on the
selected date. The draft shows the periods and applicable dates that block
publication, and the server recomputes the result at publication. Retaining
an existing lesson at the same time and place, adjusting its coverage or
materials, or cancelling it remains available under the usual Daily Plan
checks. Daily Plan uses the same campus-qualified room picker as recurring
planning. It lists active physical places without a dedicated residential
assignment. Editing the descriptive room label preserves the location link.
Choose No linked room to clear it explicitly. The current published day uses
the same exact room identity as the effective timetable.

Recurring timetable and Daily Plan use the same teacher choices. An administrator
can schedule an active staff person for a teaching period without issuing an app
assignment. A dated draft carries that exact person forward from the published
timetable. Its published occurrence keeps the person as the teaching lead and
preserves the separate requirements for acting as an attendance recorder,
reviewer or coverage respondent. Scheduling checks compare the canonical person
when checking a dated teacher clash.

An older Daily Plan client omitting the new person field retains the appointment
on the same teaching period unless it selects an account or changes the period
type. New clients can clear the person explicitly. A draft based on an old
baseline that omitted a currently scheduled teaching person must be prepared
again. Previously published days keep their recorded history.

New class and academic course activities use the linked place’s campus window
when saving a draft or publishing the plan. Without a linked place, class
activities use the class’s effective primary campus on the scheduled dates.
Courses without a linked place and classes without a current placement use
the institution term. For course activities, the linked place supplies the
campus time zone. An explicit online or off-site activity uses the time zone
reviewed in that plan. A course with an unspecified location uses the institution
clock. Site clock changes require another review of an affected draft and leave
published plans intact. Campus filters use the same location precedence for
class activities. The planner names the campus and place hierarchy in its
location choices and draft review. A restriction added after draft creation is checked at
publication. An earlier publication remains in effect under the normal
revision and cancellation rules. Enrollment, promotion, exams and historical
attendance keep their owning term contracts.

## Recurring period operating clocks

At publication, each dated recurring period uses the room’s campus clock.
Without a room it uses the class’s primary campus on that date, including a
configured virtual campus. An unplaced class uses the institution clock.
A class move can therefore change the clock of later occurrences in the same
version. Publication validates the local time at each site and refuses missing
or repeated times at clock changes. The accepted version retains its zone and
exact instants for each occurrence. Review shows the scheduling rule and the
published arrangement lists the zones used.

Conflict checks compare instants, including adjacent civil days in other zones.
The existing teaching calendar still owns roster context, and the institution
continues to own permission dates. An older published timetable without dated
clock evidence retains its original institution fallback. Daily Plan, legacy
timetable slots, campus closures and staff coverage keep their separate source
and acceptance rules.

## Daily Plan operating campus

The planner opens on the selected campus’s local date unless the link already
names a date. A class with a dated primary placement uses that campus as the
plan’s default. For an unplaced class, an administrator can choose an active
campus for the one-day plan. Preparing the draft records the campus without
changing the class placement or assigning authority. A current draft or
publication cannot be moved to a different planning campus. The institution
clock remains the fallback for an unplaced class without a one-day selection.

New periods use the linked room’s campus first, then the recorded one-day
campus or the dated class placement. The same resolved campus governs teaching
closures and term bounds. Accepted periods keep their recorded time zone and
instants. Periods that have already started cannot be rewritten. Omitted
planning-campus fields keep the existing choice and older rows retain their
previous fallback.

The Work queue dates draft publication against the selected planning campus,
then the dated primary placement, then the institution. It prioritises today's
drafts and the next planned day within fourteen days, using effective teaching
periods and earlier drafts to select the next day. Recurring timetable draft
urgency uses the class placement's local start and end dates. Teacher assignment
gaps use each effective period's accepted end instant and clock. An active
teacher attached by person identity requires no app login to count as assigned.
Campus-filtered Work retains unlocated items and limits located items to the
selected campus. Exact day plan and timetable links retain civil dates and IDs.

## Event and examination publication

Event coordination is discoverable for the same institution administrators that
the Event owner already authorizes. Event and session date/time inputs use their
chosen venue clock, with institution time for unlocated entries. Each reviewed
instant is accompanied by the selected time zone. Draft save and publication
recheck the current venue clock, and a changed clock requires review. Mapped place
labels come from school-owned place records. Migration 376 retains both Event
and session clocks alongside the saved instants. Subsequent campus clock changes
preserve the accepted clock, original session occurrence and cancellation
history. Older clients can continue submitting instants without a reviewed
clock, and earlier published sessions use their retained occurrence when present.
Earlier event-level clocks without saved evidence display UTC. Event detail and
review use the institution's presentation locale when confirmed. PostgreSQL converts the retained instant to the
venue-local date before the occurrence is created.
[PostgreSQL date and time functions](https://www.postgresql.org/docs/17/functions-datetime.html#FUNCTIONS-DATETIME-ZONECONVERT).

Attendance takers and duty staff on newly published Events reserve their
canonical person for the session. Organizer access alone conveys management
authority. On-site staff stay outside the learner attendance register unless
already included as learners. For earlier published sessions, availability
resolves missing staff commitments from the Event owner's assigned account and
canonical person, including sessions that predate the occurrence projection.
Only active commitments are derived for conflict checks. The original roster,
publication evidence and attendance remain unchanged. An unknown historical zone
uses UTC for the transient comparison, with overlap determined by the saved
instants. Cancelling the Event releases its commitment. Publication checks commitments on nearby civil
dates according to exact time overlap. The same check applies to physical
examinations using their accepted invigilators. A retained legacy Event class
test may overlap only its own effective academic class and subject lesson when
the lesson contains the entire test. This exception applies to either booking
order and to the individual pair of occurrences. New class tests, including
converting an ordinary event draft, use the Assessment owner. Existing legacy
class-test drafts can be saved and published against the unique effective
subject period in the class’s own teaching calendar, using the retained period
clock and exact date/term roster. A refused Daily Plan publication caused by the common
conflict validator rolls back its attempted schedule and retains the exact
refusal with the existing command. A retry returns the original outcome,
including after the competing commitment is cancelled. A new reviewed command
may then publish. The venue, roster and authority
continue to belong to the Event or Examination owner. A rejected Event lifecycle
command that was durably recorded returns the exact account, institution,
record, operation, request key and revision. The client can release its pending
lock after receiving that proof, including on an exact retry. Unconfirmed or
mismatched failures stay retained for recovery.

## Course lab batches

Open a configured course, then choose **Plan sessions** and select a reusable
People group under **Lab batch**. **Manage lab groups** opens the existing
directory for setting up groups such as A1 and A2. Whole-course sessions keep
their normal roster. A batch session includes only learners with both a dated
course enrollment and a dated group membership. The responsible instructor,
permission checks, course term, schedule conflicts and publish review use the
existing activity owner. Batch membership does not create enrollment, add
credits, or grant authority.

Publication records both source revisions and their overlapping intervals.
Later group edits take effect for a published schedule through its dated
revision flow. Scope grants and record selection stay with their existing
owners. The course selector and lab batch selection travel together in a saved
draft. Older clients missing the batch field cannot broaden that draft.
[PostgreSQL interval bounds](https://www.postgresql.org/docs/17/functions-conditional.html#FUNCTIONS-GREATEST-LEAST).

## Teaching preferences and reviewed suggestions

Accepted owner direction, 17 October. This is a target, not a claim that a general
timetable generator or preference collection workflow has shipped.

- **Manage Timetable** is an assignable, institution-scoped permission. Reuse
  canonical people, staff, classes, subjects, terms and spaces; do not introduce
  another teacher or room catalogue or infer permission from a job title.
- A preference invitation is an owned Request with typed Core command, event,
  message and outcome lineage. Teachers author their own availability and subject
  preferences; responding does not grant management access or accept an assignment.
  Recheck tenant, actor, recipient, effective assignment, deadline and revision.
- Mutable reminders, escalation and suggestion behavior require approved,
  institution-versioned configuration. No hidden automation, inferred consent,
  inferred eligibility or invented physical evidence.
- Suggestions use bounded deterministic, conflict-aware search. Show hard
  constraints, objective, input revisions and limitations. Exhausting the search
  bound is not proof that no solution exists; do not claim global optimality
  without proof.
- Accepting a suggestion saves a native revision-checked draft. Publication is a
  separate authorized operation through normal conflict validators. Preserve
  published history, attendance, substitutions, closures and effective dates.
- Live and Simulation use the same domain owners and selected-world clock,
  authority and isolation. Acceptance includes mobile review, loading/failure,
  stale responses, retry and correction, not only a generated result.

## Evidence sources

- Arbor new-year setup: https://support.arbor-education.com/hc/en-us/sections/9228082090909-New-School-Year-Setup-guide
- EduPage dated publication versus substitutions: https://help.edupage.org/?lang_id=1&p=u3/u343/u3040
- Lantiv required versus desirable constraints: https://timetabling-turbo.lantiv.com/wiki/Turbo8-Constraints.html
- CBSE foundational annual-planning guidance (2019, not a universal calendar): https://cbseacademic.nic.in/web_material/circulars/2019/15_circular_2019.pdf

## Release gates

Tenant isolation; stale revision and idempotent retry; draft invisibility; future
activation; bounded expiry; closure/day-plan precedence; historical preservation;
conflict rejection; new-year copy without enrollments; mobile and keyboard review.
Track actual results in IMPLEMENTATION_PLAN.md. Existing migration-ledger drift
must be reconciled before normal deployment; do not rewrite checksums silently.

## Delivered scope and deliberate limits

- The earlier standalone class editor was superseded on 14 October. Recurring
  timetable viewing, editing and draft review share the canonical timetable
  workspace. Recurring class timetable opens a horizontally scrollable weekly
  grid for the selected term and class. Draft cells open the exact period editor.
  Published configurations and the regular term pattern appear as read-only
  grids with their schedules kept separate. Academic settings retains year
  preparation, closures and targets.
- An empty pattern can generate school-day timings and a break. Periods use the
  existing subject/teacher editor; a day can be copied to selected weekdays,
  including Sunday. Teaching allocation remains reviewable before publication.
- Academic Structure saves coaching batches through the existing class-section
  identity, enrollment and campus room placement. A batch can have one optional
  same-day shift in campus clock time. Both times must be supplied or cleared
  together. Timetable planning displays the shift and uses it to initialise and
  bound generated draft lessons. Editing the shift leaves published timetables,
  records and attendance in place. Reusing class structure for a future year
  copies the shift as catalogue data while the new term stays inactive.
- Calendar teaching-day indicators use the effective schedule. Assessment dates
  are read-only projections with family/staff scope checks, not duplicate events
  or automatic lesson cancellations.
- New publications start after today. Same-day exceptions use Daily Plan. A
  published start date cannot be overwritten; a new range cannot silently mask
  an already scheduled later start. End the range before that start or select a
  later start. This release does not provide cancellation of a published recurring
  version or a general-purpose constraint solver.
- Preparing a year leaves terms inactive. Enrollment/promotion and activation
  remain separate existing workflows, not implied by copying a class structure.
- Migration 054 was transactionally applied to local preview and isolated test
  databases. No remote migration, push or deployment was performed.
