# Roles and contextual assignments

Decision: 7 October 2026. This supersedes the work-type/immutable-workflow-alias proposal.
Status: implemented locally with automated verification; physical phone/product acceptance remains required.
Applies to schools, colleges and coaching centres.

## Product model

| Concept | Meaning | Example |
| --- | --- | --- |
| Position | Descriptive employment information; never a permission grant | Mathematics teacher |
| Role | A named bundle of supported actions | Class mentor, Assessment reviewer |
| Assignment | Person + role + resource + effective dates | Kavita → Class mentor → Class 7A |
| Workflow | The actual process in the owning module | Enter marks → review → publish |
| Cover | A temporary, accepted operational assignment | Cover Tuesday's second lesson |

One person can have multiple assignments. Permissions are additive, within each assignment's
scope. A narrow role does not subtract rights granted by another active role. The staff profile
shows all the contributing assignments so an administrator can see this.

A role is not an employment designation, workflow, eligibility gate or institutional authority.
There is no separate work-type catalogue and no duty-to-role eligibility matrix.

## Simple administrator experience

One entry: **Staff setup & leave**, with **People / Roles / Leave / Settings**.

- People opens a separate staff profile. Filter assignable roles by scope, then
  choose the role, exact target and dates. Review shows the selected subject for
  a class appointment, or All subjects when applicable. The save verifies the
  reviewed role revision under the existing authorization and role lock. If
  the allowed actions changed, the administrator reviews the current role
  before trying again. Campus and building roles use a named Campus Setup
  record. Department roles use a saved Organization department with an explicit staff review.
  Institution roles apply across the workspace. No permission selection is required for normal staffing.
- An onboarding Work Profile can complete the remaining required employment
  checks and assign its first role in one review. The administrator attests to
  the displayed checks and reviews the role, target and dates. The default
  start is the institution's current calendar day. The server rechecks the
  work and role revisions, exact pending checks, current authority and scope.
  Both changes commit together. An exact retry returns the same receipt.
  App access keeps its existing checks, and an offline staff role does not
  send an invitation or create an account. Individual employment checks and
  separate assignments remain available for other workflows. A department
  role whose reviewed membership changes when the person activates must be
  reviewed again using the current member list.
- The profile groups assignments by role, not one full card per exam or journey. Assigned,
  Not assigned and History views show which roles are held or missing; search finds exact scoped
  work. Scheduled/offered states remain explicit and history is read-only. Role totals count
  distinct role IDs, while assignment counts retain the individual authoritative records.
- Roles lists built-in templates and institution custom roles. Customise a template or start blank,
  name the role, choose its resource context and select supported actions in plain language.
  Required read permissions are selected automatically. This is a real permission bundle, not a
  renamed template with hidden immutable permissions.
- **Create role → Start from** offers Hostel warden, Maintenance lead, Gate
  security and Mess manager as editable drafts. Each starts with the existing
  institution-wide setup or operation permission for just that area.
  Administrators review and save the role, then separately choose the
  person and effective dates on their work profile. Named work on a stay,
  repair or dining service follows the owning module's appointment.
  Counsellor intake appointments and case access remain in **Student care →
  Care team**. [NIST's role assignment model](https://csrc.nist.gov/projects/role-based-access-control/faqs).
- Exam, event and journey staffing stays in those planning screens. Those same records appear on
  the staff profile automatically. An administrator can change their access role there without
  creating another assignment or eligibility record. Replacing the assignee remains a domain action.
- Staff see **My work**. Onboarding is collapsed after completion; leave and coverage keep their
  existing screens. The role model does not redesign navigation, headers, themes or other domains.
- Changing a custom role's actions shows how many existing assignments will change and requires
  confirmation. Current revision and assignment count are checked again by the server.

## Supported resource contexts

| Context | Supported action families | Assignment owner |
| --- | --- | --- |
| Institution | Gate entry/exit, ordinary member invitations, student records, fees, borrowing, repair intake, accommodation, dining setup, departure planning, communication, AI | Staff profile |
| Class | Attendance, photo attendance, timetable, follow-up, communication, report remarks, class activities/tests, AI | Staff profile / existing class staffing |
| Campus | Published teaching timetable, campus term windows, or campus QR check-in windows for the exact campus | Staff profile |
| Building | Published teaching timetable for rooms within the exact building | Staff profile |
| Department | Published lessons led by staff reviewed at appointment who are still part of the department | Staff profile |
| Event | Event read, bounded management, session attendance | Event plan |
| Assessment | Read, marking OR independent moderation | Assessment plan |
| Journey | Operating the assigned trip | Journey roster |

Only implemented platform actions are selectable. Custom roles cannot create new software
operations, an arbitrary workflow engine, administrator membership, institutional approval
authority, safeguarding case access, publication powers or unbounded data access.
Assessment roles cannot combine marking with independent review, or give an examiner the
moderator's actions. Existing workflow-state and independence checks remain in force.

## Storage and migration

Migration `052_scoped_access_roles.sql` evolves the existing physical
`staff_responsibility_types` table into a contextual role catalogue. Its old name, code and
clone lineage are compatibility details, not additional product concepts.

- `context_kind` identifies the supported resource boundary.
- `capability_permissions` is editable for institution roles. Built-in permission bundles remain
  platform-owned. A custom role need not have a template.
- `staff_responsibility_assignments` stores direct institution/class bindings.
- Native class, event and assessment staff records have an optional `access_role_id`; journey
  records have separate primary/backup overrides. Null uses the slot's standard role.
- `staff_role_bindings` is a read-only union of those authoritative records, not another writable
  assignment table. Profiles, effective-access explanations and scoped checks share it.
- Native assignment access revisions prevent stale updates. Ending a class assignment retains its
  historical record. Replacing a trip collector clears that former person's custom override.
- Existing unrelated records are not deleted or reset. Earlier work-type clones become editable
  custom roles with their supported context.
- The old create/edit work-type HTTP routes return 410 with an upgrade message. Older physical
  role/eligibility tables and compatibility endpoints may still exist, but are not consulted by
  operational authorization and are not exposed by the current setup UI.
- Free-text exam, transport or safeguarding duties are not a substitute for domain staffing and
  cannot activate those modules. Unsupported historical tasks remain historical work, not access.

The server-only projection is not granted to PostgREST's anon/authenticated roles. Its
PostgreSQL17 ownership follows the application tables. This does not claim the
separate non-owner-runtime/RLS deployment gate has been completed.

## Authorization contract

Every command needs an active account and institution membership, a matching permission on
the same scoped binding, and the owning module's current workflow checks.

Never combine an action from Class A with a read-only relationship to Class B.
A UI route or visible button is not authority. Position and old eligibility rows are not grants.

- Class actions use the class permission resolver; reports and class-test planning additionally
  check their native subject/date/workflow conditions.
- Campus, building and department timetable appointments enter the same read-only role-binding projection.
  Timetable rechecks the active actor, linked Work Profile and appointment dates. Campus scope
  matches the lesson's explicit room or the class's dated campus when a room is absent. Building
  scope requires an explicit room within that building's current place hierarchy. The scoped
  result includes published lesson times and places. Participant records, draft plans, and links
  to register or source actions require separate authority.
- Campus term windows, QR check-in windows, event register timing, event
  observation timing and daily register deadlines are separately assignable
  actions. Staff find their available settings under **Areas → Timetable → Campus rules**.
  Each editor lists only campuses for which the staff member holds that exact action.
  The owners recheck the active account, staff profile, campus and dated role in
  the selected world. Writes hold shared locks on the authority rows through
  admission and save. Revocation blocks further reads, writes and receipt replays
  for the former appointee. Institution administrators retain access to the saved
  settings and history. These actions do not confer attendance recording, role
  administration or timetable publication authority.
  [PostgreSQL row-level locks](https://www.postgresql.org/docs/17/explicit-locking.html#LOCKING-ROWS).
- Department coverage uses saved links for active staff and heads within the department and its
  reporting subtree. Timetable intersects those links with the staff approved at appointment.
  Editing a title, department label, or chart membership cannot add someone outside the original
  approval. End the prior appointment and review a new one to expand coverage. End current
  appointments before removing the department. The history retains ended appointments.
- Teaching a class no longer automatically grants marking access to every assessment.
- Actual examiner/moderator assignments determine assessment scope; role overrides can reduce
  actions but cannot swap their procedural meaning.
- Trip identity, assignment acceptance, rider scope and journey state remain required.
- Messaging rechecks the class/student context and current participants. Automatic class groups
  acquire an explicit class relationship; membership in an old conversation is not a lasting
  authorization grant after a class role ends.
- Attendance follow-up resolves the student's current class permission.
- Built-in legacy timetable-only relationships retain their prior teaching access only where
  no explicit class binding exists. An ended or disabled explicit binding prevents that fallback
  from resurrecting access. This is a compatibility bridge, not a new setup choice.
- Dated support exceptions remain an internal continuity mechanism; they do not bypass the
  owning domain's resource or workflow checks.
- Governance offices, seats, delegations and resolutions remain separate. Editing software
  access does not authorize institutional decisions.

Role/assignment changes are transactional, tenant-scoped, audited and emit access-update events.
Role edits lock and recheck assignment impact; native assignment updates use current revisions.
Demo seeding is add-only for the new example and does not reset administrator edits.

## Verification and release boundaries

Required evidence: fresh migration plus demo seed; current-institution provisioning; built-in
and custom role creation; prerequisite handling; cross-tenant denial; native assignment changes;
stale-edit rejection; immediate revocation; same-resource action checks; audit/outbox records;
staff-profile links; mobile layout and keyboard dismissal.

The implementation plan records actual results. Local tests are not proof of a production
deployment, legal compliance, physical device acceptance, or completion of every blueprint domain.

## Retained assignment foundation and boundaries

Scoped assignment evidence remains effective-dated and audited: offered work needs
the exact person's acceptance where its owning domain requires it; decline and
revocation retain a reason, and ended work grants no current access. Native class,
event, assessment and journey staffing remains with those modules and is projected
into the profile rather than duplicated. Temporary coverage follows the
[leave and coverage contract](STAFF_LEAVE_REVIEW_CONTINUITY.md#native-leave-coverage-lifecycle).

The retired fixed responsibility catalogue, duty-to-role eligibility matrix and
portal-selection model are not additional authorization gates. Descriptive
positions, institutional offices, technical roles and actual assignments remain
different facts. Restricted care, independent assessment review, publication,
physical handover and institutional decisions require their own current evidence;
a free-text duty or custom permission bundle cannot manufacture those powers.
