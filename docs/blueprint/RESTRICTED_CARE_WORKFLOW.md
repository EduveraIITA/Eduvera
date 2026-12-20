# Restricted care workflow

Status: original local workflow from 4 October 2026; exact intake/continuity repairs verified
against disposable PostgreSQL and component tests on 27 October. Combined-release authenticated
UI and institution-operating review remain separate gates. This is an operational record, not
legal advice or a compliance certificate.

## Purpose and applicability

This workflow gives an institution a deliberately narrow place to receive and handle a concern
about a child or minor. It is capability-based so the same boundary can be enabled for a school,
college, coaching institution or hybrid whenever minors are enrolled. It is not automatically
enabled as an adult learner conduct, counselling or grievance system.

Owner-directed college extension (20 December 2026): the restricted care owner also accepts
an explicit `learner_wellbeing` purpose for concerns about confirmed adult learners in a
configured college. `child_safeguarding` remains the purpose of all existing cases and team
assignments. Staff select the purpose and use the child safeguarding route for a known minor
or uncertain age; programme participation alone does not establish adulthood. Adult wellbeing
supports confidential consultations, safety actions, follow-up, recorded outcomes and human
review of appropriate external reporting or referral. It does not implement the statutory
student-grievance or sexual harassment committee process. A college configures separate dated
primary and alternate wellbeing recipients rather than reusing its child safeguarding routes.

The implementation follows the blueprint's restricted-care boundary: assigned referrals,
explicit ownership, an urgent external-contact path, recorded actions and outcomes, and no broad
feed of allegations. Institution leaders validate their reporting and emergency procedures
and name the responsible people before operational use. The record can identify an authority
specific to its jurisdiction, such as an Indian Special Juvenile Police Unit, when that is
the authority contacted.

## Roles and access

- Any active staff member may record a concern, but staff can select only a currently assigned
  student. An unknown/unlisted child can be recorded without selecting a student; identifying
  details then remain inside the encrypted note.
- An adult learner subject is an exact canonical campus person in a current, active learning
  offering enrollment. Staff can select a learner from their own current teaching offering,
  or an administrator or explicitly assigned adult wellbeing team member can search current
  college learners. The memory-only paginated search uses a private request body to keep
  learner names and IDs out of request URLs. Confirmed legacy minor identities and retired people are excluded from
  adult selection. The server rechecks the exact subject at intake, keeps `student_id` empty,
  and never creates a school student or gives the subject an app account or access to a case.
  An unlinked intake remains available when identification is unknown or outside scope.
- Administrators configure dated `primary` and `alternate` care-team assignments for an active
  staff member. Role labels are designated lead, deputy lead, institution head, counsellor and
  external liaison. These labels route intake; they do not confer unrestricted case access.
- The existing first-administrator primary assignment starts on the institution's local date.
  When no recipient is configured, the case queue directs administrators to Care team and
  keeps the external reporting guidance available. Route counts count each eligible account
  once, even if it holds multiple roles. Intake checks the selected route again
  before submitting, and the server decides eligibility at dispatch. Counts, ownership routing,
  handover and orphan recovery match the immutable care purpose as well as the route. The alternate route
  continues to exclude the reporter when the ordinary handler may be involved.
- Opening a case creates an intake-only reporter assignment and a full owner assignment. Only
  explicit active assignments can read case content. A principal or administrator cannot browse
  an unassigned case merely because of job title.
- Today, Work and the compatibility Requests queue use the same current-owner check
  for open cases. The entry carries a generic label and an exact case/revision link.
  It follows an accepted handover and clears on closure. The case screen rechecks
  access on open. Intake-only reporters can still consult their own intake receipt.
- When the ordinary handler may be involved, the request must use the separately configured
  alternate route. The reporter cannot be selected as alternate owner for that intake.

## State and commands

Case state is `open -> triage -> active -> closed`. Reporting state begins as
`assessment_required`, then records either `reporting_required` or `not_applicable`. Recording an
external authority report changes it to `reported`. Supported protected entries are safety action,
contact, case note, outcome and handover; handlers can also reassign the owner with a reason.

Every command checks the expected revision. Closure fails if the reporting assessment is still
open or a required external report has not been recorded. The software never calculates whether
a report is legally required: an authorised human records that assessment and the external report
evidence. The person recording an external report selects the authority actually contacted. Adult wellbeing
uses the local police or other actual external authority/referral option and excludes the
child-specific reporting authorities. All existing state and revision checks apply.
The protected intake page directs people in immediate danger to the emergency services
that serve the incident location. This page has no verified incident location or dispatch
number, so it provides no dial action. People should follow the approved emergency
procedure without waiting for the application.

## Data boundary

- Intake and handling notes, reporting rationale and external references use AES-256-GCM
  encryption with a deployment secret distinct from the cookie secret. Additional authenticated
  data binds ciphertext to its institution, case, entry and entry type.
- The deployment refuses to start in stage/production without a separate restricted-case key.
- Audits retain actor, time, action, IDs and revision metadata. Transactional outbox and ordinary
  notifications contain only neutral identifiers and a generic prompt to open the restricted
  workspace. They do not copy protected narrative or authority references.
- All six restricted-care tables are institution-scoped, have PostgreSQL RLS enabled, expose no
  PUBLIC/anon/authenticated grants and share the direct application owner. Cross-institution
  relationship triggers reject invalid links. The same-institution canonical learner foreign
  key and mutually exclusive subject kinds prevent mixed or cross-institution identities;
  retained care purpose and canonical learner subject are immutable. The learner subject is
  projected only inside explicitly assigned protected case views.
- Case closure preserves evidence. There is intentionally no delete command in this slice.

## Acceptance evidence

### College learner wellbeing — 20 December 2026

Disposable loopback PostgreSQL migration and `restricted-care-learner-wellbeing.integration.test.ts`
passed with canonical offering enrollment, separate adult recipient configuration, current
teacher lookup, exact intake retry, unauthorized subject and case access refusal, confidential
handover, closure assessment, and neutral outbox/Core projection. The existing continuity
suite passed six tests; the Simulation-only test was skipped. The focused universal-client
care-native/command tests passed 32 tests. Compiled-server and authenticated visual checks
are owned by the combined-release acceptance rather than this source-level test evidence.

### Exact intake and continuity — 27 October

- Each new concern has one stable intent ID. A committed save with a lost response is
  reconciled by its exact actor/world-bound receipt; retrying the unchanged intent does not
  open another case. A genuinely separate concern is never merged merely because names or
  narrative match. Previously uncertain saves remain retained after later access errors.
- Intake and case actions traverse the existing Model Core command/receipt and event-journal
  ports before native acceptance. Core holds only a secret-key payload commitment, opaque
  case/native receipt IDs and revisions. Notes and external references remain encrypted in
  their owning care tables, never ordinary events, notifications or Core outcomes.
- Reads, commands, receipt confirmation and route eligibility require a current canonical
  acting account endpoint plus active staff membership in the selected institution/world.
  Closing app access cannot leave an inaccessible owner falsely shown as operational.
- The exact current owner can explicitly hand confidential responsibility to a currently
  eligible lead on the same protected route. The ordinary-handler-involved route cannot hand
  the case back to its reporter. Prior full access ends; an original reporter retains only
  their own intake receipt. Changing an intake-team assignment alone does not revoke an
  independently retained case assignment.
- A separate administrator recovery view exposes only opaque case reference, current owner,
  protected route and revision, in ten-record pages. It appears only for an open case whose
  exact owner assignment, staff membership, account or canonical endpoint is no longer
  active. A revision-checked explicit assignment restores responsibility to an eligible
  same-route lead; administration does not itself grant access to allegations or later notes.
  Original reporter/assignment identities remain immutable even when a departed subject is
  revoked. Protected recovery reasons are encrypted, not copied into revocation metadata.
- New ownership appears in the same native assigned-case queue and neutral attention update;
  this repair does not claim a new configured mailbox/reaction handover protocol or automatic
  safeguarding decision. The complete typed-mailbox protocol remains a separate coordination
  boundary. Revoked or inactive recipients are excluded from new update audiences.
- External reporting offers editable **Reported at**, defaulted to the selected-world current
  instant and rejecting a future instant. Actual report time remains distinct from the
  server-owned recording time displayed in the record.
- The recovery cache contains only opaque references. Exact callable drafts remain active
  session memory only, are removed after terminal confirmation and dropped across actor/world
  scope changes. They are not persisted to browser storage as unencrypted protected drafts.
  A full browser restart can therefore require checking the exact retained native receipt;
  no offline protected-narrative storage or automatic replay is claimed.
- Simulation deliberately omits captured original note/report bodies. The common UI labels
  that omission instead of presenting an empty history as no evidence. New run-local intake,
  reporting and handover still use the same owning encrypted records and command path.

Source-level regression evidence: `backend/test/restricted-care-continuity.integration.test.ts`
(six native checks and one real COW check, including unchanged Live/sibling state);
`frontend/src/features/restricted-care/restricted-care.test.tsx` and
`CarePendingReceipts.test.tsx` (18 component checks). The original five HTTP checks are
migrated to canonical identity fixtures and stable command IDs; their compiled-server gate
is owned by the combined release. Institution legal/operating validation remains required.

### Original workflow coverage

1. Primary and alternate dated roles can be configured only by an active administrator.
2. A staff reporter can create encrypted intake; the reporter sees only that intake receipt while
   the assigned owner sees the full protected record.
3. Unassigned users, including administrators, cannot discover or read a case.
4. An involved ordinary handler forces the alternate route.
5. Required reporting blocks closure until external authority evidence is recorded.
6. Protected text is absent from outbox and ordinary audit metadata.
7. Emergency guidance, case queue, intake, full-handler actions and care-team settings render in
   the existing responsive teacher/principal shell.

Automated evidence: `backend/test/restricted-care.integration.test.ts` (5 passing cases),
`frontend/src/features/restricted-care/restricted-care.test.tsx` (3 passing cases), backend and
frontend type-check/lint, and backend production compilation.

## Explicitly not implemented

- Automated police/SJPU/CWC/helpline filing, email/SMS/WhatsApp delivery or proof of receipt.
- Guardian notification; disclosure can itself create risk and requires authorised human judgment.
- Interviews, investigation plans, medical/psychological diagnosis, credibility scoring or risk AI.
- Evidence/document upload, retention disposition, legal hold, redaction/export or subject-access
  handling. These require the privacy and object-storage gates before production use.
- Statutory student grievance adjudication, POSH case management, adult learner self-service
  intake or subject-access workflows. These require their own applicability, confidentiality
  and escalation contracts. The bounded staff-recorded college wellbeing route described above
  is within the existing protected owner.

## Required operational review before release

The institution must validate its named primary and alternate recipients, after-hours fallback,
local authority contact procedure, guardian-disclosure decision path, staff training, device/privacy
conditions, retention schedule and a tabletop drill. Authenticated UI review on both mobile and
desktop remains open; synthetic tests do not approve the workflow for a live child-safety case.
