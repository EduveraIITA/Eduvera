# Unified people groups and connections

Owner direction: 20 October 2026. One understandable People experience must serve
the evolving campus, rather than separate student, guardian and employee
directories. This contract extends the existing People, Universal Institution,
Model Core, enrollment, employment and organization owners; it does not replace
their invariants with freely editable tags or a generic business graph.

## Product model

**Add a person once. Connect them to people, groups and work as needed.**

People and Groups are the primary views. Opening People goes straight to its
searchable, paginated directory. A person opens one canonical profile. Details
and actions appear only when relevant and currently authorized. Import is a
secondary, purpose-specific action; the existing enrollment import is not called
a universal people importer unless its supported semantics actually broaden.

Name is sufficient to add a passive person. Creating or correcting that person
does not require an app account, academic year, class, guardian or employment.
Affiliations can coexist. An employee who is a guardian and attends training is
one person, not three profiles with separate attendance identities.

The profile can show groups, supported person connections and contextual
Learning/Work/family summaries, opening focused owning actions. Enrollment,
guardian linkage, employment and app access attach explicitly to this person.
Existing-person selection uses canonical IDs and current revisions; a matching
name, phone or email never silently merges identities. Import review must make
existing-person attachment explicit and preserve its receipt/history.

Owner clarification, 21 October: creation and name correction use one Name field.
Do not infer family-name boundaries or alter internal spacing, spelling or script.
The current API's legacy `first_name` / `last_name` keys can carry the complete
name in the former and an empty latter; this is compatibility storage, not a new
claim about a person's given or family name. Existing long names must remain
visible without truncation, with any current editing limit explained.

When an administrator adds a Work Profile, an explicit campus choice takes
precedence. Without a choice, a single active campus supplies the first primary
placement on that campus’s current date. With zero or multiple active campuses,
the profile remains unplaced until a campus is selected. Automatic placement
commits with the profile and carries no app access or responsibility. Exact
retries of reviewed intake return the original result, including any placement.

## Adding several people

Owner direction, 21 October: attendance setup and the People directory should
offer the same understandable way to add one person, import a spreadsheet or
paste a list, while preserving the originating task. This is neutral person
creation, separate from the [reviewed student-enrollment importer](#reviewed-student-enrollment-import).
It does not create enrollment, employment, groups, app accounts or invitations.

The shared entry opens directly to Name, accepting one person or a pasted list
with one full name per line. Do not require an additional source-choice click for
routine entry. Import file remains a secondary action in that same sheet. Preserve
typed names when switching away and returning; never split a name at spaces or
commas. A single unambiguous name can be checked and added directly. For a list,
inspect the selected sheet/column and review names before any
creation. A supported-format and row limit must be visible. Parse files locally;
send only selected names for authorized name-match review, not contacts or unrelated
spreadsheet columns. An explicit new-person save may also carry the selected
optional descriptive connection, contact email and contact phone. Save these
atomically through the existing owning person command; never follow creation with
an unreported second contact write. Empty optional cells are omitted. Validate
against actual storage bounds (email 254 characters, phone 32); never truncate or
guess numeric phone values whose leading + or zero may already have been lost.
Reusing a specific existing person does not overwrite their contact details or
affiliations from the file. Those corrections stay in the revision-checked profile
workflow. The downloadable template includes at least ten synthetic people and
marks Name required and Connection, Email and Phone optional. It is not a universal
enrollment, employment, family-link or app-access import.
Do not execute formulas, macros or external links. Unsupported
formats and invalid/oversized inputs fail visibly rather than being guessed or
silently cut off.

Name matching is a warning, never an identity decision. Case/whitespace-normalized
matches within the file and among current authorized campus people require an
explicit choice: use a specific existing person, add a different person with the
same name, or skip. No automatic merge, first-result selection or account inference.
Candidate lists remain bounded and do not expose protected contact/family data.
If a chosen record changes or permission is lost, refresh the review rather than
silently substituting another person. Similar spelling is not proof of identity;
exact-name checking must not claim fuzzy or universal duplicate detection.

The initial bounded implementation may execute the existing per-person prepared
Core commands with stable per-row retry keys. In that case it must explicitly
report partial success and retry unconfirmed rows with the same keys; it must not
claim the enrollment importer's atomic batch semantics. Accepted rows retain their
normal owning person/DT identity and audit evidence. Closing or returning must not
hide accepted records, and selected-world imports cannot fall back to Live.

## Reviewed staff CSV intake

The staff directory offers **Import staff from CSV** for authorized campus
administrators. Choose a UTF-8 CSV or paste the template into the screen.
A batch takes up to 40 rows and 64 KiB, with one active primary campus and
placement date. The template records first name, optional last name, unique staff
code, designation, teaching or non-teaching kind and optional employment type.
Blank employment type records it as unspecified.

Review matching and repeated names before saving. Each matching row requires an
explicit current campus person, a distinct person with the same name, or a skip.
A staff code already used in the institution is refused. The owning staff
command rechecks current administration and person revision. It saves the
selected rows together in one transaction using the same People, Work Profile
and campus placement path as single intake. Each profile starts in onboarding.
Employment attestations, activation, role assignments and invitations retain
their existing controls.

An exact retry confirms the original batch receipt in the same account,
institution and environment. A failed row rolls back the batch. Files are
parsed on the device and removed after reading. The protected command journal
retains only the selected request while its outcome is pending. The server
retains its ordinary per-row evidence and a compact batch receipt.

The template follows the existing quoting parser and the review follows the
existing People pattern. A server-staged draft was unnecessary for this
bounded file because local review and the atomic owning command cover the
workflow. [CSV format](https://www.rfc-editor.org/rfc/rfc4180) ·
[Review before submission](https://www.gov.uk/service-manual/design/check-answers).

## Research and adopted patterns

Primary vendor documentation was reviewed on 20 October 2026. The adaptations
below are ThatCampus design decisions, not claims that another product implements
our DT or campus semantics.

| Primary source | Observed pattern | ThatCampus decision |
| --- | --- | --- |
| [Slack people and groups directory](https://slack.com/help/articles/360003534892-Browse-people-and-user-groups-in-Slack) | Search/filter people, open a profile, and browse groups to inspect their members. | One People/Groups entry; bounded directory and focused group detail, not repeated member lists across several directories. |
| [HubSpot record associations](https://knowledge.hubspot.com/records/associate-records) | Existing records can be linked to multiple other records; relationship labels and association history explain the connection. | Reuse a stable person, select an explicit existing counterpart and show purposeful connections with history. Do not copy optional automatic domain-based association for identity or authority. |
| [SAP organization structures and charts](https://help.sap.com/doc/4d95a5faa8cf48c7a801a338d9a9cc06/2605/en-US/SF_EC_Company_Structure_Overview.pdf) | Reporting/position structure is presented as a view of underlying people and organizational records, with scoped chart/search visibility. | Structure is a contextual view, not a mandatory person category or one universal hierarchy. Keep profile and relation visibility authorized. |
| [Microsoft Entra administrative units](https://learn.microsoft.com/en-us/entra/identity/role-based-access-control/administrative-units) | People can belong to several administrative scopes; authority over a contained group does not automatically confer authority over each member. | Membership, containment, reporting, app access and purpose-specific authority stay distinct. No permission inheritance merely from drawing or moving a group. |

These are documented product patterns, not firsthand usability certification of
the vendor applications. Existing ThatCampus screenshots and actual local flows
remain the acceptance evidence for the implementation.

## Relationships are typed facts not badges

- A tag is an optional benign search label. It cannot create enrollment,
  employment, eligibility, consent, disclosure rights or operational permissions.
- An affiliation is a dated descriptive association. It is not a class enrollment
  or permission grant, and one person can have several.
- A reusable participation group has explicit dated membership. Academic classes
  and organization units retain their respective owning lifecycle and identifiers.
- A person connection has reviewed meaning, direction/inverse, effective dates,
  same-institution scope, source/revision and correction history. Only supported
  kinds are offered. The initial new informational kind is mentoring; guardian,
  care and reporting semantics remain with their existing owners.
- An activity role such as attendee, lead or recorder applies to that activity.
  Assigning a recorder does not make them an attendee or grant recording access.
- App access is a separate explicit authentication-endpoint link. Responsibilities
  and authority remain current, scoped and purpose-specific.

Family/contact relationships do not imply permission to receive all records,
authorize leave, give consent or collect someone. Those powers retain explicit
owning validation, dates, restrictions and revocation. Adult/basic enrollment
must not universally require a guardian. Sensitive family/employment sections
must not be returned merely because someone can view a participant's name.

## Groups and structure

The default is a finite group list with counts, not every member of every group.
Group detail pages members and history. An optional structural view can reveal
supported containment or reporting context without making a graph editor the
entry experience.

Descriptive participation-group containment is distinct from organizational
reporting and academic enrollment. It is same-institution, effective-dated,
revision-checked and cycle-free. Multiple independent hierarchies are not forced
into one person parent field. Containing a group does not automatically include
its descendants' people, grant access or change any published activity roster.

Organization's existing department/team/position editor remains authoritative;
the first refinement must not create a second person-reporting tree or fabricate
employment to place someone in a generic group. Existing source-specific
bookmarks remain authorized and lead to the exact person/context where supported.

### Learning groups and course offerings

An existing learning group uses canonical people, dated learner enrollments and an
explicit teaching appointment. A passive learner needs no app account. Instructor
delivery or private academic actions still require the current account endpoint and
the owning scoped responsibility; group membership alone grants neither.

In Academic structure, a class or coaching batch can optionally link to a term
or semester in its academic year. The class list shows the assigned term, and
the same catalogue write sets or clears it. An operator can save a new term,
class or subject, or edit an unlinked record, directly from the form. Edits to
linked records still require a reason and explicit confirmation of the impact.
A new term choice must be an
active term owned by that institution. Inactivation preserves the existing
reference. Older catalogue clients preserve it by omitting the field. The
term is class catalogue metadata. Enrollment and timetable keep their existing
explicit term selections, and academic year rollover leaves the destination
class link empty until explicitly set. [PostgreSQL foreign-key constraints](https://www.postgresql.org/docs/17/ddl-constraints.html#DDL-CONSTRAINTS-FK).

Optional Course details bind that same offering to an existing campus term and
subject, a stable course code, positive credits and an optional programme key.
The same review can record weekly lecture, tutorial and practical hours. They
are separate from credits and serve as a reference when planning sessions.
Leaving all three blank keeps the hours unspecified. Entering any value treats
the other blank fields as zero. The server accepts up to two decimal places and
at most 168 hours combined. An older editor omitting the field preserves saved
hours. Current editors can clear them explicitly before the course context is
used. [UGC undergraduate credit and contact-hour framework](https://www.ugc.gov.in/pdfnews/7193743_FYUGP.pdf#page=12).

**Courses & learning groups → Programmes** lets an institution administrator
maintain a programme code, display name, optional degree or award, and a link to
an Organization department. In Course details, selecting that programme binds
its stable ID and reporting code. Programmes and departments stay descriptive.
Course enrollment and teaching appointments still own participation and access.
Earlier courses with a standalone programme key remain readable. An older client that omits the programme ID can keep an existing
link when its code agrees. A used course still retains its original context.

The administrator can update a programme name, award or department without
changing its code. Move or unlink programmes before removing or reclassifying
their department. The same reviewed Organization transaction can rename the
department without breaking its existing links. Repeated catalogue saves return
the exact recorded outcome by request ID and reviewed revision.
[PostgreSQL deferred foreign keys](https://www.postgresql.org/docs/17/sql-createtable.html#SQL-CREATETABLE-PARMS-DEFERRABLE).

Basic coaching or learning groups remain usable without those fields. Do not create
a compatibility class, student, staff profile or duplicate person to operate a
college course. A person may hold several parallel or elective enrollments with
independent dates and source revisions. Course context already used by an
assessment, report scheme or published timetable version is retained, including
after that timetable is cancelled; a different course needs a separate offering.

Initial roster setup is distinct from changing an operating course. Once published
teaching or assignments, or marking/results work exists, Add learner / End
registration cannot bypass the reviewed elective-change owner. That flow reviews
the exact person, source and
destination enrollment, effective date, future timetable impact, catch-up
disposition and named Finance handoff. It preserves earlier submissions, marks,
published audiences and other parallel enrollments. Pure operating-course withdrawal
without a destination currently needs a separate supported withdrawal workflow;
the generic group end action must explain that limit instead of inventing one.
See [Scheduling](PEOPLE_SCHEDULING_AND_ATTENDANCE.md) and
[Finance](FEE_INSTALMENT_AGREEMENTS.md#course-change-financial-review).

#### Academic structure for multiple education models

This is the target for [institution onboarding](PROGRESSIVE_CAPABILITY_ONBOARDING.md#61-one-first-setup-for-each-new-workspace)
and its academic setup. Reuse the existing programme catalogue, People, Organization,
enrolment, offering and scheduling owners. Extend their contracts progressively.

| Academic concept | Meaning and examples |
| --- | --- |
| Programme or curriculum | A planned course of study such as **B.Tech Computer Science** or an IB Diploma Programme. A qualification, awarding body, branch/major or external framework can be attached where it applies. Version requirements when they differ by cohort. Academic ownership is separate from physical campus. |
| Intake, cohort and stage | **2026 intake** identifies who entered together. **Year 1** or **Level 4** identifies a stage of study. An intake can progress over time. Some learners and offerings need neither link. A school class can have an optional homeroom. |
| Catalogue subject or course | A reusable learning definition like **Data Structures**. Its display label can be Subject, Course, Module or Unit. Credits and contact hours are separate. When credits are used, retain their named basis and source. Equivalence requires a reviewed academic mapping. |
| Offering and teaching group | A delivery of a catalogue course, with a dated or rolling window when needed. A **Lab Group B** or section can have its own roster, instructor and meetings. Several cohorts or programmes can share an offering. A simple coaching batch can operate starting with one group and no qualification, formal year or catalogued subject. |
| Academic calendar, period and session | An academic calendar contains institution-defined date windows such as **Semester 1**, a marking period or a short block. Parallel and overlapping windows can exist where the owning rules permit them. An intake window is distinct from a teaching or grading period. A dated timetable occurrence has its own time and place or virtual context. |
| Enrolment and membership | Programme enrolment, cohort membership and offering enrolment are separate effective-dated references to the same canonical person. An elective, visiting learner or standalone workshop can have its own eligible roster. Staff appointment, app access and safeguarding authority remain separate. |

The canonical route into academic setup lets people start at their first task, using
the existing editors with relevant vocabulary. Campus Setup shows placement and opens
the owning academic editor. Maintain stable IDs, source links and existing history as
the consumers of class and term records migrate. Retain legacy class and coaching
records and their accepted labels until their read, write, import and history paths
are covered. Replace the required year-string key gradually with scoped period
identifiers and explicit dates. Reconcile legacy values that map unambiguously and ask
an authorised administrator to resolve ambiguous mappings. Keep current ownership
through enrolment, schedules, attendance, marks, reports and exports.

Academic Structure lists named calendars and saves new names and renames using
the existing `sis.manage` catalogue command and receipt. Migration 358 gives
existing calendars a starting revision while preserving their IDs. A rename
keeps the date windows, enrolments and links attached to that identity.
Names added by the editor must be distinct within the institution.
The same editor creates and revises named teaching, intake and grading periods
and classes. A named write binds the exact calendar and, for periods, the type
to the catalogue receipt. Existing periods keep their calendar and type.
The institution calendar remains the default for requests from older clients.
The class matrix uses the calendar selected in Academic Structure, displays it
in the review and binds the named calendar to the exact command and its resulting
classes. A named-calendar matrix is enabled only with the corresponding server
capability. Duplicate checks and academic-year key resolution use that calendar.
Teaching periods in separate calendars can use
the same name and dates. New or changed teaching dates within the same named
calendar and academic year must be disjoint. Classes may select an active
teaching period in their own calendar and academic year.

The existing programme intake form can link a campus and one reviewed active
intake window. It suggests an agreeing campus and programme calendar, or the
one configured default. When both exist and disagree, the administrator must
choose which calendar to use before linking a window. The selected window is
checked for current revision, institution and intake purpose. The People group
keeps the exact campus, window and reviewed revision if defaults later change.
Its current detail can show updated window dates, while the accepted receipt
keeps the dates that were reviewed. The optional link leaves dated membership,
course enrolment and app access with their existing owners.

The assessment owner applies reviewed grading periods through the
[assessment cycle](OFFLINE_ASSESSMENTS_RESULTS.md#teaching-period-and-calendar).
Effective campus, programme and offering assignment coverage remains an
acceptance gate.

## Digital twin integration

People owns the authoritative person. Creation uses the prepared Core command,
owning transaction, typed accepted event and outcome to register its stable DT
entity immediately. A passive person is not an authenticated actor by inference.
The stable human agent and its account/channel endpoints follow the reviewed
human-identity lifecycle when that person can act or receive protocol work.
Synthetic behavior likewise needs approved institution configuration.

Groups and relationships use source-owned typed temporal projections. Many
memberships cannot be implemented by repeatedly replacing all relationships of
the same kind, or by circumventing the generic command's bounded edge limit.
Projection writes identify owning source, revision, precise interval and selected
environment; ending one link must not erase another source's valid link. Core
retains references/lineage, not copied family or employment records.

Normal domain invariants and current authority apply before mutation, including
exact retries. Accepted changes and their Core evidence commit atomically. Dates
and corrections retain the difference between effective time and recorded time.
Historical activity, attendance and signer snapshots are not reinterpreted using
today's names, membership or family arrangements.

Live and Simulation use the same APIs, screens, domain services and typed Core
ports bound to the selected store/clock. Person/group/relationship counterparts
are run-local, including newly created entities. Meaningful selected-world
changes must leave Live and sibling runs unchanged. Real account credentials,
membership issuance and email invitations remain explicitly Live control-plane
actions; Simulation cannot borrow those effects or silently fall back to Live.

## Verification and delivery

Delivery requires exact-person enrollment/guardian/employment attachment without
duplicates or implicit invitations; authorized bounded profile/relationship
disclosure; group pagination, dated membership and cycle prevention; retry,
stale-review, cross-institution and rollback checks; immediate DT registration;
and actual COW source-owned relationship mutation with unchanged Live/sibling.
The common UI must be checked in blue Live and amber Simulation, including direct
links, back paths, empty states, recoverable errors and mobile interaction.

The implementation plan records completed slices and remaining gaps. This
contract is not itself proof that every adapter, import format, relationship
kind, organizational structure or deployment gate has shipped.

## Reviewed student enrollment import

Academic Setup offers the existing people roster entry for neutral directory
creation. The People Add entry also leads to the reviewed staff CSV form.
Formal student enrollment uses the separate CSV template and review below.
A programme intake, course offering, elective or rolling group receives its
people through its existing membership or instructor-managed enrollment
editor. There is no general CSV importer for these memberships. Importing
directory people does not create membership, employment, formal enrollment,
an invited account or an operational grant.


This purpose-specific import creates enrollment and family records; it is not the
neutral names importer above, an account-provisioning tool or a mass-update tool.
Use the authorized People enrollment-import action with an existing academic term
and classes. Current administrator authority is rechecked at every API and commit.
Additional access through a delegated role requires its owning authorization, not
inference from a visible import button.

Download the template and upload UTF-8 CSV, bounded to 512 KB and 500 students.
Malformed quoting or wrong headers fail before creating a draft. One row represents
one student and one primary guardian. Column order may vary; names must match:

| Columns | Contract |
| --- | --- |
| `admission_number` | School-unique, case-insensitive; 2–64 letters, numbers, slashes or hyphens. |
| `first_name`, `last_name` | Retained enrollment-import schema; last name may be empty. Neutral People entry still uses one Name and does not infer name boundaries. |
| `date_of_birth` | `YYYY-MM-DD`, before enrollment and not in the future. |
| `class` | Existing class label in the selected term's academic year. |
| `roll_number` | Integer 1–32767, unused in that class and term. |
| `enrolled_on` | First roster date, `YYYY-MM-DD`, inside the term. |
| `guardian_key` | Optional explicit within-file family reference; letters/numbers/underscore/hyphen, maximum 64 characters. |
| `guardian_first_name`, `guardian_last_name` | New guardian identity; last name may be empty. |
| `guardian_phone`, `guardian_email` | Contact for a new guardian; email optional. |
| `relationship` | `mother`, `father` or `guardian`. |

Review per-row results, correct included rows or explicitly skip them, then review
the exact included students, family links, dates and skips before confirming.
Existing admission numbers are never overwritten. Select an existing guardian
only after verifying that person; search results are never auto-selected. Reusing
an existing guardian uses its canonical record, not replacement CSV contact data,
and grants no leave-signing authority. A repeated `guardian_key` may identify
siblings only when name/contact facts or the selected existing guardian agree.
Blank keys create separate guardians. Name/phone similarity is only a warning.
This bounded legacy schema does not make a guardian universally compulsory for
all campus people or adult enrollment.

The complete selected batch commits atomically or not at all. It creates native
student/person, guardian/person, relationship and enrollment links with scoped
foreign keys; accounts remain optional. No marks or attendance observations are
invented; new subject-attendance aggregates start with zero recorded classes.
Roster-effective dates govern visibility. Affected submitted registers return to
Draft with marks preserved and roster-change audit; a locked register blocks the
batch until an authorized reopening or corrected start date.

Upload retries retain an upload key; final retries retain the reviewed revision
and token and return the original receipt. Row edits reject stale revisions;
commit repeats identity, roster, guardian and finality checks under ordered locks
and compares the exact review snapshot. Writes, audits and outbox facts share one
transaction, with bounded batched inserts and no remote calls while locked.
Draft updates notify only current campus administrators; committed class updates
reach authorized administrators, assigned teachers and linked guardian accounts.
Events contain IDs, never raw imported contacts, and use normal cache invalidation.

Raw rows expire after 24 hours: a bounded sweep and opening an expired draft clear
them. Cancel and commit clear raw input immediately. Minimal batch history and
committed enrollment references remain; backups have an independent retention
lifecycle. Reports require current permission, `Cache-Control: no-store`, explicit
download and spreadsheet-formula neutralization. Sensitive CSV rows are not copied
into audit payloads.

The importer accepts CSV only, not XLSX or arbitrary column mapping, and handles
one primary guardian rather than custody/second-parent imports. Further family
links, record corrections, invitations and progression retain their owners. It
does not roll back committed people by deletion. Acceptance includes isolated
200/500-row batches, malformed/oversized input, explicit identity selection,
stale/duplicate commands, cross-campus denial, locked-register blocking, rollback
and event privacy. Local timings are not a managed-PostgreSQL load guarantee;
institution process review and production non-owner RLS/backup policy remain gates.

## Connected student enrollment lifecycle

An enrollment decision changes a durable canonical person's placement, not their
identity or unrelated academic, financial, family, transport or care history.
The supported bounded operations are Move class, Withdraw and Transfer out.
Each ends the current placement on campus-local today with an audited reason;
Move creates a new placement in the same term with a reviewed class and roll.
Bulk next-term progression uses the existing Promote a class flow. Its source
and destination classes must belong to their chosen teaching calendars and academic
years. The destination starts after the source period ends. The preview binds
the two periods, mappings, reviewed roster and effective placement dates to a
fingerprint. The service checks it again under the scheduling lock. Named
calendars require the fingerprint. Older callers can still confirm on the
institution calendar without the additive field, under the same scope and date
checks. An unconfirmed save is reconciled through investigation of the existing
records and audit rather than automatic retry.

Enrolment and CSV choices identify the exact teaching period and show its
calendar. CSV upload requires explicit period selection for the entire file.
Promotion starts each new placement on the later of the destination start and
the institution date. The People directory and lifecycle read defer those
placements until their effective date and retain the source in history.
Same-term Move, Withdraw and Transfer out continue to take effect today.

Load the current enrollment and ordered history. Preview checks `sis.manage`,
current enrollment ID/revision, local date, same-term target, roll availability
and affected attendance finality, then stores a 30-minute input/impact review
without changing the roster. Commit locks review, campus authority and the student
advisory boundary and repeats those checks. An identical retry returns its receipt;
stale or expired reviews require fresh review. Impact counts identify submitted
registers, upcoming non-final assessments, active transport and open departure
plans without claiming those downstream records were changed.

`is_active` identifies a placement that has not ended through the lifecycle.
Current placement also depends on its effective date. `inactive_from` is exclusive, so an old
placement is valid before that date and a replacement begins on it. `exit_kind`,
`exit_reason`, `ended_by`, `ended_at` and `revision` retain decision evidence.
Partial uniqueness permits same-term history but enforces one active placement per
student/term and one active roll per class/term. Legacy inactive rows may be marked
`term_completed` with unknown actor rather than fabricated provenance. There is
no hard-delete action.

After explicit confirmation, bounded mechanical propagation reopens affected
submitted registers as Draft with marks preserved; final registers block it.
Destination aggregates are initialized without deleting source aggregates. Native
lifecycle/register audits and a scoped `people.updated` fact commit together.
No account, guardian power, money, consent, transport assignment or safeguarding
authority is terminated automatically; impact is a handoff to its owner.

Verify movement, withdrawal/transfer, history, stale/duplicate review, roll conflict,
tenant denial, final-register refusal, draft reopening and atomic audit/events in
`backend/test/people-lifecycle.integration.test.ts`, plus authorized phone/keyboard
flows and meaningful selected-world isolation. The migration and test source are
not themselves fresh-release evidence; record actual deployment/device limits in
the current delivery record.
