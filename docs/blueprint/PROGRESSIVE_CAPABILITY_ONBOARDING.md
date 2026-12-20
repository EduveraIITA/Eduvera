# Progressive capability onboarding

Status: accepted product contract, 18 October 2026. This decision supersedes the
archived two-lane formal-institution-versus-coaching entry flow and universal
pre-operation activation gate. Those earlier proposals are not active contracts.

21 October extension: [End-to-end campus workflows](END_TO_END_CAMPUS_WORKFLOWS.md)
preserves this promise across all 22 owner stories. It defines the expanded target,
not delivered capability. New journeys use this same onboarding and theme contract.

26 October extension: [Whole-campus guided setup](WHOLE_CAMPUS_GUIDED_SETUP.md)
defines the optional resumable whole-campus starting point. It asks for no complete
campus information upfront; contextual detail and existing imports grow the same
canonical campus over time. Choosing this guide alone does not select every goal.

## 1. Product promise

> **Start anywhere. Build the whole campus as you go.**
>
> Choose one or several things to run first. This only shapes where we start; nothing is
> locked. People, places, schedules and rules you add once are reused everywhere, so you can
> grow from one register or gate to a connected campus without starting over.

This promise must be visible before the first setup question. A person selecting **Entry & exit**
is not buying, creating or being confined to a gate product. They are choosing the first useful
view into one ThatCampus system. Attendance, timetable, examinations, communication, staff
coordination and future supported capabilities remain available to add to the same campus.

### Institution workspaces and branches

**Profile → Workspaces** shows the signed-in person's institution memberships.
Creating a workspace provisions a separate institution with its own people,
records and access. Each physical campus or branch stays in its institution.
The **Campuses and branches** link opens the selected institution's Campus Setup
when the current workspace manifest grants access. Adding a branch there
selects the new location without changing the selected institution.

## 2. Decisions the first answer makes — and does not make

The purpose selection may determine:

- the first domain journey and suggested order;
- which minimum prerequisites are requested now;
- which demo examples and initial Today cards are most relevant;
- which selected outcome is offered first when several share setup work.

It must not determine:

- institution type, legal form or education stage;
- a permanent module bundle, price edition or tenant type;
- whether another capability can be used later;
- a second people, class, place or schedule catalogue;
- organisation verification status;
- permanent navigation hiding.

Capability activation is additive and reversible. Selecting several outcomes produces a shared
route: for example, Attendance and Entry & exit collect people once, then reuse those identities
in both operations.

In Areas, current starting points keep their authorized workspaces and entry
prerequisites up front. Areas with work needing attention stay visible. Other
authorized starter areas appear under **More available areas**. If preferences
are missing, unavailable or have no matching area, the directory uses its
ordinary ordering. This preference applies to the selected Live administrator
workspace and has no effect on permissions, direct links or Work.

Discoverability must reflect the current owning service's authority. The shared
workspace exposes active institution administrators' existing Assessment coordination
and Reports & remarks actions without requiring a fabricated class or learner record.
An authorized course instructor can originate the first course assessment before
there is an assessment assignment: the assigned-assessment entry requires actual
assessment-recording permission, a current canonical person and an effective-dated
`can_publish` teaching appointment on an active academically configured offering.
A staff title, course appointment alone or saved link grants none of these rights.
Detail and action requests still recheck current identity, campus, world and owning
permissions. This metadata contribution does not alter the retained class-based
client response contract or expose private marks through navigation; the existing
course readers use their explicit supported course context. The
[discovery boundary](../../artifacts/core-completeness-2/review/workspace-discovery-source.json)
records the current owner, assignment, revocation and selected-world checks.

## 3. The first question

Use domain outcomes, not internal modules or organisation categories.

**What would you like ThatCampus to help you run?**

- Attendance
- Entry & exit
- Timetable & classes
- Examinations
- Student performance
- Staff coordination
- Messages & family communication
- My whole campus
- Just explore

The control is multi-select. Directly beneath it, say:

> **Choose one or several. This only decides where we start — every ThatCampus capability stays
> available.**

`My whole campus` is a request for a guided progressive plan, not a request to complete every
catalogue before entering the product. `Just explore` opens a safe, representative product tour
or demo without fabricating a customer campus.

As supported workflows expand to admissions, fees, clubs/events, services,
placements and completion, organize the outcome catalogue into understandable
groups with search/progressive disclosure. Do not show 22 unqualified working
tiles. Distinguish implemented, preview and planned outcomes; a selected plan
cannot enable an absent workflow. Whole-campus guidance recommends an initial
two or three outcomes and can be paused/reordered; it never creates another realm.

Do not ask **school or college?**, **coaching or organisation?**, **which package?** or **what is
your campus name?** before this question.

## 4. Identity and trust are progressive

The minimum persistent-account step is an email address, phone number, passkey or approved SSO
identity. A public product demo can precede it. Account possession/security and organisation
verification are distinct.

On founder account creation, ThatCampus creates:

- a stable account/person identity;
- a private provisional operational realm/workspace identifier;
- a provisional owner/administrator context bounded to that private realm;
- no claim that the user represents a verified institution.

This is not the applicant/join entry contract. A public admission link binds the
application to its destination campus. Applicant authentication must not create
another campus, enroll the person or grant broad member/administrator access.
Signed invitations supply the intended person, scope and supported acceptance;
recipients cannot choose their own powers. Assisted completion retains the true
officer's action and the same applicant case. Explicit identity resolution and
account links remain required; name/email resemblance is not authority to merge.

The founder context is established through the narrow audited bootstrap in Model
Core §15.4. Perform only the authority ceremony needed for the first chosen
private operation. Full governance structure and public verification are not
prerequisites. Retain required independent approval and any explicitly permitted
single-founder exception; never convert bootstrap into permanent super-admin.

The internal identifier is not a user naming task. Until an outward-facing name is needed, the UI
can say **Your campus** or use the selected operation's domain language.

A campus person can participate without signing up. Optional **Invite to app**
belongs beside that existing person, not in a compulsory staff/student setup
wizard. Ask only for the recipient email, then let the recipient authenticate or
set their own account password through the email-bound invitation ceremony.
For neutral `member` invitations, new or email-unverified accounts must also
confirm a fresh mailbox code issued after opening the invitation; possession of
the original complete invitation is not independent mailbox proof. Never expose
that separate code to the sender, API client, demo mode, logs or Model Core.
Unavailable delivery fails closed. A verified existing account still proves its
current password. The legacy role-specific invitation ceremonies are not yet
covered by this additional proof and remain a separately recorded migration gap.
Link the same canonical person and human agent; never create a second
person, infer enrollment or manufacture a staff profile to obtain app access.
The neutral `member` context grants no operational authority automatically.
Stable app identity is not a temporary visitor entitlement: each job, building
or service keeps its own current scope, dates, revocation and retained-obligation
policy. Joining opens the accepted campus's shared work, not founder setup or a
new visitor portal. Existing engagement-specific continuation is a later owning
domain contract, not an arbitrary user-supplied redirect.
Show **Invitation pending** until acceptance, and **App account · You** for the
current linked owner even after their campus-person name is corrected. Inactive
retained access is not a new invitation opportunity. Manage/resend/revoke stays
contextual to that person and requires current invitation authority.

These credential/membership actions run only in Live. A selected Simulation uses
captured identity facts but cannot issue real app invitations or silently borrow
Live account-control effects. Email delivery availability is reported truthfully;
creating an invitation or an email provider accepting it is not recipient
acceptance and is not proof that app access has been activated.

Offer an optional workspace name in first setup so the founder can recognise it in the app.
Require the appropriate outward-facing name only when an invitation, document, invoice,
branding surface or verification request uses it. Keep the legal name and evidence with
their owning workflow.

Organisation verification lives inside the working app as a trust task. Its neutral state is:

> **Not verified — your private work continues. Verify when you need trusted organisation
> features.**

Verification may gate a verified badge or public claim, a claimed email domain/SSO connection,
regulated payments, or an approved external integration. Each boundary names the exact benefit
and evidence needed. It does not erase, freeze or invalidate private work.

### Sales demonstration entry

Owner direction, 19 December 2026. Anonymous Sales demo entry opens the fixed
dedicated sales service, where the salesperson enters a four-digit PIN, chooses a
fictional institution type (Coaching centre, School or Engineering institute),
then selects an available account. Account choice creates the ordinary writable
session for the exact existing synthetic user and institution. The chooser shows
unprovisioned institutions as Coming soon. All three configured institutions are now active: eight coaching accounts, eight school accounts, and 17 engineering institute accounts across three campuses.

The PIN is a deployment-owned secret. The server enforces service/database
isolation, three consecutive incorrect PIN attempts per client before a 15-minute
lockout, a shared service-wide abuse limit, a short-lived transport/client/catalogue-bound grant, the
current configured account's membership, active identity and MFA eligibility.
The app holds the PIN and grant only for the sign-in interaction and commits the
ordinary cookie or native bearer session through its existing lifecycle. A correct
PIN before the third failure resets the failed-attempt count. The ordinary institution sign-in flow and public read-only demo retain their existing
identity rules. Assigned account credentials remain a discreet recovery option for
the fictional sales service.


## 5. Progressive-campus diagram

```text
                         WHAT DO YOU WANT TO RUN FIRST?
              Attendance   Entry & exit   Timetable   Exams   …
                    \           |             |        /
                     \      choose one or several     /
                      v                              v
             +------------------------------------------------+
             |              ONE CONNECTED CAMPUS              |
             |  People · Places · Groups · Schedules · Rules  |
             |                 Evidence · History              |
             +------------------------------------------------+
                         |                         ^
            ask only what the first job needs      |
                         v                         |
                 RUN A REAL OPERATION              |
                         |                         |
                         +--- ADD THE NEXT ONE -----+

       First setup saves shared preferences once. Domain setup
                 asks only for the missing prerequisites.
```

Selected outcomes are labelled **Start here**. Unselected outcomes are labelled **Add anytime**.
The visual must never imply separate products orbiting an empty hub; it communicates one growing
model in which every completed operation enriches the same campus.

## 6. Acquisition-to-first-value story

This ten-beat story preserves the strong approach of the first onboarding journey pack: show the
real product, let a person understand it through a role perspective, and reach a genuine outcome
before asking for broad setup.

1. **Promise:** an ad or recommendation says ThatCampus can start with one campus job and grow.
2. **Product proof:** the public site shows real connected workflows and offers a no-form demo.
3. **Demo perspective:** the visitor may view Principal/admin, teacher, gate operator or family
   examples. This personalises the demo only; it does not assign their real role.
4. **Real product moment:** the demo performs a connected task and shows the downstream result.
5. **Keep your work:** the person supplies only email or phone to create a private workspace.
6. **Purpose:** they select one or several outcomes to bring into ThatCampus first.
7. **Connected promise:** the progressive-campus diagram shows Start here, Add anytime and the
   shared foundation. If several outcomes are selected, ThatCampus recommends the shortest shared
   path and lets the user change priority.
8. **First setup** offers a short, resumable workspace profile and relevant defaults after the
   purpose choice. Continue to the selected domain with any remaining prerequisites and
   reuse or import existing data where possible.
9. **First outcome:** the user performs the operation in the normal workspace — not a setup-only
   mini-app — and sees an accepted result.
10. **Progressive operation:** Today opens with the result, useful next steps and a quiet path to
    Campus setup. Other capabilities remain visible as Add anytime; verification is a separate
    trust task, never a universal blocker.

From **Profile → Your campuses**, an account can explicitly create up to ten
private campus workspaces, including the one created during first-time
onboarding. Invitations and campus locations within one workspace do not count
against this limit. Retrying the initial onboarding or an explicit creation
request returns the workspace already created for that request. Additional
workspaces use the normal campus switcher and receive separate memberships and
onboarding records.

### 6.1 One first setup for each new workspace

Product direction for international onboarding. This section defines the target experience.
The founder answers questions in one journey after choosing what to run. Members who join
by invitation, applicants and participants follow their existing entry paths. The workspace
name, profile and existing answers are reused when an administrator adds another capability,
opens setup on another device or returns after interruption. A second campus or programme
gets its own scoped setup through the existing owner. It does not replay workspace onboarding.

| Step | What the founder sees | Decision and scope |
| --- | --- | --- |
| 1. What would you like to run? | Choose outcomes or explore | Keep purpose first. Suggest the shortest path to a first operation. Exploring requires no institutional profile. |
| 2. About your institution | Workspace name, **Where will you operate first?**, workspace language and a preview of the first location and time zone | Offer name and language with visible defaults. Select country or territory when known and region only where it changes a relevant choice. Offer physical, online and hybrid. For a physical site, confirm its own zone before the first date-sensitive write. For online delivery, confirm the scheduling zone independent of location. Allow private exploration or draft setup with unknown country or incomplete details. A browser or device zone is a suggestion. |
| 3. How is learning organised? | A multi-select of **School**, **College or university**, **Tutoring or test prep**, **Vocational or professional training**, and **Other / decide later** | Show when an academic goal needs it, or when the founder chooses to personalise academics. The choices suggest labels and first tasks. They can coexist across campuses or programmes and may be changed. Ask only for the education levels that matter to the chosen academic work. |
| 4. Review your setup | A short preview of names, vocabulary and dates as they will appear, plus **Start setup** | Show only choices with an effect on the selected path. Let the founder edit suggestions or skip optional settings. For academic starts, offer **Use an existing roster or catalogue** and **Set up one group or course** within the same journey. Domain forms validate and own the actual writes. |

The shared profile records the meaning and scope of each saved answer, including explicit
choices, accepted defaults and fields left unknown. A suggestion from language, region or
institution activity has no effect until accepted. The first setup has one durable
continuation and handles duplicate submission, restart and conflicting edits by reusing the
existing workspace and current saved revision. Resuming an existing draft or accepted
operation keeps its validated continuation. **Institution settings** is the canonical
destination for later edits to shared preferences. Existing institutions get an optional
review of their current settings when it is relevant. They keep their established settings,
work and access.

The short start should let a tutor or gate operator go straight to the first useful task.
A founder who already has academic data can choose **Set up academics** in the same journey
and enter or import curriculum, programmes, calendars and their first groups together. Ask
the following only when the founder chooses that setup or the first operation needs it.

| Starting academic setup | Ask first | Collect when useful |
| --- | --- | --- |
| School | Level or year group and class/section name, with examples. Reuse an existing roster or create the first group. | Curriculum or exam board per applicable programme or stream, academic calendar and actual teaching days, optional homeroom, grading policy and reporting periods. |
| College or university | Choose whether the first job is to manage a programme/intake or teach a course. Reuse or add the relevant programme, cohort or offering. | Official programme name/code and award where appropriate, owning faculty/department, intake, stage, study period, credits and their scheme, teaching sections and timetable. |
| Tutoring or test prep | Name the first tutoring group or batch, or start with an individual learner. | Exam or subject, rolling or fixed intake, regular meeting times, on-site or online delivery. A formal year and award stay optional. |
| Vocational or professional training | Name the first course, workshop or run. Use familiar labels for its learners and trainers. | Qualification/framework, competencies, accreditation, delivery mode and placements when the workflow needs them. Regulated evidence belongs to the qualification or governance workflow. |
| Mixed institution or other | Choose the first applicable setup or start with neutral wording. | Add another programme, site or way of working inside the same authorised workspace. Neutral setup can start with people, places and activities. |

Start with a few relevant choices and one primary action per screen. Put optional detail
behind clear actions that say what will become possible. For instance, **Add teaching dates**
helps publish a timetable, and **Add award details** helps prepare credential records.
Use examples such as **Grade 8 · Section B**, **JEE Main · Weekend batch**, and
**B.Tech Computer Science · 2026 intake**. The default room setting appears only where a
group needs a base. Teaching assignments, timetable publication, roster effects, fees,
regulated claims and verification remain explicit domain actions. Accepting defaults
creates no empty curricula, sample learners, approvals or policy assignments.

Keep regulatory registration, legal identifiers, payment details, learner identity
documents and dates of birth out of the shared profile. The authorised operator
provides them only inside an applicable workflow. If two features use the same
confirmed fact at the same scope, offer to reuse it. Evidence or consent required
by an owning workflow still has to satisfy that workflow's rules.

Retain reviewed onboarding imports and source identifiers through the existing domain
resolution paths. An owner who already runs a student information or training system
can select it as the source for the records they already manage. The setup explains which
records ThatCampus can import or read and which system remains responsible for changing them.
Keep preview, match review, role checks and correction with the data owner. See
[External-system coexistence](EXTERNAL_SYSTEM_COEXISTENCE.md).

See [localisation and configuration scopes](UNIVERSAL_INSTITUTION_MODEL.md#13-locale-jurisdiction-and-terminology)
and [academic meanings](PEOPLE_GROUPS_AND_CONNECTIONS.md#academic-structure-for-multiple-education-models)
for the records that make these choices work.

## 7. Minimum paths by outcome

| Starting outcome | Ask now | Do not ask yet | First accepted value |
| --- | --- | --- | --- |
| Attendance | group/class label, participants, responsible person or current operator, attendance method | buildings, fees, exams, full academic year, organisation type | submit the first register |
| Entry & exit | entry point label, operator/device method, a person or import strategy, exception owner if the rule requires one | classes, subjects, timetable, campus legal profile | record the first accepted entry/exit |
| Timetable & classes | groups, sessions, available people/places only as used | every room/resource, finance, verification | publish or test the first bounded schedule |
| Examinations | candidate group, subject/assessment, date/window, responsible person | unrelated daily timetable, gate topology, full staff directory | create the first valid examination plan |
| Messages | sender context, first audience, delivery/consent requirements for that channel | full campus topology, unrelated learners/staff | send or safely queue the first message |
| Whole campus | choose the first two or three operational outcomes and show their shared route | a universal completion checklist | complete the first outcome and retain the expansion map |

Date-sensitive actions in the table use the explicitly confirmed effective operating
zone. A missing zone is the prerequisite for that write. The founder may continue with
unrelated setup, supported private drafts or exploration.

Prerequisite resolution classifies every requested item as reusable, required now, optional later,
conflicting/duplicate or unavailable by authority/rule. The journey explains why a required item is
needed and returns to the same outcome after it is supplied.

In first Attendance setup, a selected class keeps its own teaching calendar and
exact period. New classes in this flow inherit the institution calendar. The
setup asks for review when that calendar has several applicable periods and
retains the same class, period and roster on repeat submissions. A selected
class with a primary placement uses the campus clock for the first civil day,
weekday, and the initial timetable projection. An unplaced class uses the
institution clock. The return link uses the first selected weekday within the
teaching period. If that date would use another campus clock after a dated
placement change, review a different date or use Timetable. Register readiness,
recording and the compatibility queues use the dated class clock and keep the
original bounds when a register already has a retained occurrence. Authority
checks keep their institution and dated assignment rules. The ordinary Timetable
activity flow continues to support roll call for groups and people without a
formal class.

### 7.1 Readiness for an action, not an institution-wide count

Qualify readiness by requested operation, actor, scope, selected world, source
revision and effective authority/rules. A staff member or examination existing
somewhere on campus does not establish readiness for this person's action.
Distinguish enabled, ready to operate and first operation accepted. Setup saved is
not a submitted register, confirmed payment, issued loan or accepted offer.

Each new capability extends the existing pack contract with domain-owned
prerequisite results, ordinary action destinations, permitted responsibility
templates, work projections, closure/correction, export/disable/history behavior
and Live/Simulation acceptance. The expanded minimum-setup table and all-story
endings are in [End-to-end campus workflows](END_TO_END_CAMPUS_WORKFLOWS.md).

## 8. In-app progressive setup

Campus setup is organised around:

- **Working now** — capabilities with enough accepted data to operate;
- **Useful next** — the smallest additions that unlock a user-selected next outcome;
- **Available anytime** — the wider ThatCampus capability catalogue;
- **Trust & connections** — organisation verification, domains, SSO and integrations when useful.

There is no universal campus-completion percentage. A one-room operator running attendance can be
fully ready for Attendance without branches, transport or examinations. Readiness is per outcome
and uses accepted data, not manually ticked setup boxes.

### 8.1 Operating continuation and preferred landing

Completing setup must hand the person into the real operation without subsequently losing that
context. When the owning domain accepts the first capability setup, the same transaction records a
server-backed **operating resume** containing its vetted goal and destination. The resume is campus
state, not a browser-only convenience and not proof that the first operation itself has occurred.

Root entry, login and a refreshed account page may use that resume only when all of the following
remain true:

- the workspace is ready and the resume is in its operating state;
- the goal is a recognized progressive capability and the path is the reviewed destination for that
  goal;
- the selected institution, membership and current authority still permit the destination; and
- normal destination guards and server authorization recheck access.

An arbitrary stored path, a mismatched goal/path pair or a stale capability is ignored in favour of
the current safe role home. The resume is a **preferred landing**, not a module entitlement, product
edition or permanent navigation restriction. Changing the primary outcome or deliberately opening
another authorized workspace remains possible, and every other capability stays available to add.

Profile, Appearance and Account security are reversible account surfaces, not a change of operating
context. When opened from an authorized application screen, their Back action preserves the exact
safe same-origin path, query, fragment, history and campus context. A direct or refreshed account
URL may reconstruct that vetted return path; absent or invalid provenance falls back to the
server-vetted operating resume or safe role home. Theme changes must never reset the person to a
generic dashboard.

Timetable continuation identifies one exact source plan and revision. An accepted
editable draft remains **first use**, not a published operation; the owning
publication is what advances it to operating. Automatic personal continuation is
qualified by the current account's ownership, identity and scheduling authority,
not a campus-wide draft count or another administrator's last destination. Other
currently authorized managers may still deliberately open a shared draft through
the owning workspace. A stored URL never creates that authority.

On return, re-read the plan in the selected world. A changed revision requires
review of current truth before editing; a foreign, unavailable, discarded or
no-longer-authorized source offers recovery without creating a replacement. An
accepted draft followed by an unconfirmed publication must retain that draft's ID
and safe retry path, rather than reopening an empty editor. Publication opens the
dated schedule and, when explicitly required and permitted, its exact attendance
register. Saving a timetable must not change a different selected primary goal.
Simulation uses the same domain flow but never writes Live's onboarding resume.

For an authorized operator who starts with **Entry & exit**, the initial and resumed
destination is the normal **In & Out** workspace. Its content is prioritized inside
the stable **Today / Work / Areas / More** shell; the starting outcome never replaces
or reorders that shell. It does not create a gate-only role or hide later capability.

### 8.2 Prerequisite continuation and themed entry

Retain a server-vetted continuation for actor, realm, selected world, outcome,
operation/scope, source draft/revision, missing prerequisite and permitted return
destination. Recheck authority/revisions on return. It is not an arbitrary redirect
or authority grant. Preserve selected people, names/import, draft, page/filter and
originating task when a prerequisite sheet completes or is cancelled. World changes,
revocation and expiry require explicit recovery, not a cross-world pending write.

The founder's purpose tiles, compact approved campus graphic, shared inline
select/create/import, short decision groups and concise review lead into the real
domain workspace. Joining/applying skips founder-purpose setup and resumes the
exact invited duty/application. Use the shared theme, depth, feature identities,
Name chips/collision choices, circled-i help, 16px fields, 44px targets and
keyboard/safe-area-aware sheets. One primary action and truthful next-owner/receipt
replace repeated instructions or a parallel onboarding design system.

## 9. Migration and acceptance rules

The current formal/coaching selector and universal activation gate are legacy implementation, not
the target. Convergence must preserve secure account/session handling, audit history and useful
prerequisite computation while removing the category and verification walls.

Acceptance requires:

1. a new user reaches purpose selection without entering organisation type or campus name;
2. two or more outcomes can be selected;
3. the UI states that selection prioritises setup and never limits future capability;
4. an internal private workspace is created without a public institution claim;
5. at least Attendance and Entry & exit complete their minimum real operation independently;
6. a shared person/place entered once is offered for reuse by the next capability;
7. no capability silently creates a duplicate person/group/place store;
8. leaving verification incomplete does not block private core operation;
9. a trust-sensitive action explains and deep-links to the exact missing verification evidence;
10. adding a capability returns to the real domain journey rather than a generic setup maze;
11. the normal app shows Working now, Useful next and Available anytime without a universal score;
12. account security, authority, tenant isolation and abuse controls remain enforced throughout.
13. accepting first-capability setup and its operating resume is one owning-domain transaction;
14. login, root entry and refresh use a resume only for a recognized and authorized goal/path pair;
15. Profile, Appearance and Account security return to the exact safe originating operation;
16. invalid or external return provenance cannot become a redirect and falls back safely; and
17. Gate-first content prioritizes In & Out without changing the stable Today / Work / Areas / More shell;
18. founder, applicant, invitation and responsibility entry do not manufacture one another's campus or powers;
19. each supported new outcome can begin with its own minimal valid setup and later reuse records in another;
20. prerequisite continuation returns to the exact authorized draft/action, including expiry/revocation/world recovery; and
21. whole-campus guidance and a one-workflow start reach the same domain records and all applicable end-to-end acceptance gates.

## 10. Research rationale

The interaction follows established progressive-onboarding principles: teach by doing in the real
experience, ask only for information needed by the current task, let intent personalise a starting
state without becoming permanent scope, and collect trust evidence incrementally at the action that
requires it. External references supporting this decision are listed in the accompanying design
story paper under `design/progressive-onboarding-story/`.

### International research and product decisions

| Evidence | Decision for ThatCampus |
| --- | --- |
| [UNESCO ISCED and country mappings](https://www.uis.unesco.org/en/methods-and-tools/isced), [IB programmes](https://www.ibo.org/programmes/teach-more-than-one-ib-programme/), [India NCrF](https://www.ugc.gov.in/pdfnews/9028476_Report-of-National-Credit-Framework.pdf#page=20), [Australian AQF qualifications](https://www.aqf.edu.au/framework/aqf-qualifications) and [European ECTS](https://education.ec.europa.eu/eu/education-levels/higher-education/inclusive-and-connected-higher-education/european-credit-transfer-and-accumulation-system) | Support multiple educational activities, programmes and frameworks in one institution. Treat mappings, awards, credits and authorisations as scoped facts with their own evidence. |
| [University of Leeds glossary](https://catalogue.leeds.ac.uk/Glossary), [Oregon State section guide](https://registrar.oregonstate.edu/how-read-schedule-classes) and [University of Melbourne glossary](https://study.unimelb.edu.au/support/glossary) | The same word can designate a degree, a teaching subject or an instance. Define academic meanings first and render vocabulary by context. |
| [NIC-Japan education system](https://www.nicjp.niad.ac.jp/en/japanese-system/about.html), [Monash teaching periods policy](https://publicpolicydms.monash.edu/Monash/documents/1935774), [Umm Al-Qura academic calendar](https://uqu.edu.sa/en/App/AcademicCalendar), [Unicode CLDR](https://unicode.org/reports/tr35/tr35-dates.html#Week_Data) and [IANA time zones](https://www.iana.org/time-zones) | A calendar belongs to its operating scope. Allow institution-defined period names, multiple calendars, calendar display conventions and effective site time zones. Confirm teaching days separately. |
| [Ed-Fi teaching model](https://docs.ed-fi.org/reference/data-exchange/data-standard/5/model-reference/teaching-and-learning-domain/best-practices/), [1EdTech OneRoster](https://standards.1edtech.org/oneroster/) and [1EdTech Edu-API](https://www.1edtech.org/standards/edu-api) | Separate people, catalogues, offerings, periods and enrolments. Use explicit external ID mappings and adapters. These specifications inform the model and do not establish conformance. |
| [PowerSchool years and terms](https://ps.powerschool-docs.com/pssis-admin/latest/years-and-terms), [Oracle PeopleSoft academic structure](https://docs.oracle.com/cd/E17221_01/cs9pbr2/eng/psbooks/lsfn/htm/lsfn06.htm) and [Arlo multi-region delivery](https://support.arlo.co/hc/en-gb/articles/211903023-Manage-courses-in-multiple-regions-currencies-tax-rates) | Keep grading periods distinct from teaching periods, campus distinct from academic ownership, and reusable catalogues distinct from scheduled delivery. Expose those choices as each operation needs them. |
| [Athabasca University admissions](https://www.athabascau.ca/registrar/enrolment-services/program-admissions.html) and [Stanford enrolment groups](https://studentservices.stanford.edu/my-academics/enroll-classes/when-do-i-enroll/enrollment-group-frequently-asked-questions) | Provide for year-round admission, standalone courses and parallel programme enrolments. Intake, programme membership and course enrolment have different lifecycles. |
| [GOV.UK form structure](https://www.gov.uk/service-manual/design/form-structure) | Ask questions with a named scope and purpose. Branch within the same setup, keep an explicit skip path and measure whether people reach real work. |

Choose configurable defaults and optional scoped templates in a single workspace.
Separate school, coaching and university products would duplicate rosters and settings
for mixed institutions. A fully generic builder would require a small operator to design
its own data model. A country-only template would miss international curricula and
institutions that operate in more than one country. Start with a neutral setup usable
without a country template. Claim a local template, language, connector or regulated
workflow only for the exact tested scope and supported content.

## Company provisioning and invitation operations

Company operator is separately granted backend authority, not a campus role,
signup choice or permission checkbox. It permits institution metadata/provisioning
and company invitations, never student rosters or campus operational access. A
company operator does not automatically become a member of a provisioned campus.
The company-managed creation path and purpose-first founder path are distinct;
neither restores the retired formal/coaching selector or universal activation gate.

Company provisioning records the first operating country, when known, and an
explicit named operating clock. The India-only directory source supplies its
known country; an older directory request may omit the clock and retain the
India directory default. Manual provisioning requires an explicit clock, with
region optional. This initial country is a suggestion for the administrator’s
first location and regional format. A completed Institution settings profile
takes precedence, including an explicitly unknown country. It does not grant
regulatory authority. Foreign and unknown provisioned jurisdictions begin with
a neutral regulatory profile; the administrator reviews the applicable policy
register. A known foreign company origin also disables new INR charges until
an India country is explicitly reviewed. New sandbox checkout continues to
require reviewed India settings.

Company creation duplicate confirmation, already-linked directory identity and
code uniqueness are explicit transaction refusals. The original editor can
review and correct them after a confirmed response. All other uncertain
mutations retain the existing inspect-only handling and are never automatically
repeated.

Institution creation and its first-admin invitation commit together. Codes are
hashed, recipient-email-bound, single-use and revocable. Current company-admin
codes expire after 30 minutes; this supersedes the old 72-hour description.
Redemption activates a new account or requires the existing account's password;
it never overwrites an existing password. Recheck the original inviter's current
authority on acceptance; revoked operator/delegated rights invalidate pending
codes. Institution/account/person locks and scoped relational keys protect races
and cross-campus attachment. Pending role invitations block role deletion until
revoked/expired. Initial role choice cannot create institutional decision power.
Campus member invitations attach the explicit existing canonical person; they do
not duplicate learners/guardians or infer relationships. The additional independent
mailbox proof and remaining legacy ceremony gap are specified above.

Use the existing active company account and deployment-managed connection to grant
or revoke operator status. No application endpoint grants this role:

```sh
cd backend
node --import tsx src/database/company-operator.ts grant operator@company.example
node --import tsx src/database/company-operator.ts revoke operator@company.example
```

The CLI checks an existing active account, records the company audit and creates
neither an account nor a password. `DATABASE_URL` stays in the managed environment,
never chat/source/logs. Grant only authorized company personnel; requests and
pending invitations recheck the current grant. Synthetic company operators are
development fixtures only; production forbids demo-mode seeding. Provisioning a
college does not implement course/credit administration beyond existing owners.

### Invitation delivery security

Company first/replacement-admin and supported campus invitations enqueue mail in
the invitation transaction; the configured server worker sends after commit.
Trusted canonical HTTPS `PUBLIC_URL` builds the join link with the invitation
proof in its fragment. The app captures the proof in memory and removes it from
the browser address and route state. A valid link shows the invited address and
a **Continue** action. Branded HTML and plain text include the details for manual
entry and the expiry. A new recipient completes the separate mailbox code before
accepting. Provider acceptance, unconfirmed send and recipient joining are
separate states; manual sharing is only the explicitly permitted original invite,
never the independent mailbox-proof code.

Configure `INVITATION_EMAIL_ENABLED` and the approved SMTP or HTTPS provider through
managed secrets. SMTP requires verified sender/account ownership, valid TLS and,
where applicable, an app password rather than the ordinary account password.
HTTPS mail uses a verified sender domain; test senders can restrict recipients.
Provider/platform SMTP restrictions must be checked for the current deployment,
not copied from obsolete Railway/GCP host instructions. No embedded demo SMTP
fallback, personal mailbox address or stale hostname is a runtime requirement.

Safe failure categories must not log raw SMTP/provider responses, credentials or
private codes. `enqueueInvitation` deduplicates by invitation and token hash and
temporarily encrypts the sendable code with a domain-separated key and invitation
ID binding; it is not stored as plaintext. Disabled mail returns the explicitly
permitted manual-invitation state, not an email-delivered claim. The bounded worker
claims queued jobs and checks current token, expiry, revocation/acceptance and any
source-specific work grant. Cancelled or terminal jobs clear encrypted material.
An interrupted sending job becomes `unknown` after two minutes; unconfirmed sends
are not blindly repeated because the provider may have accepted them. Confirmed
authentication/recipient failures remain failed, distinct from ambiguous delivery.

Explicit resend rotates the code/token and enqueues a fresh reviewed job; company
resend has a one-minute cooldown and current operator checks. Replaced old jobs
cannot deliver an outdated invitation. This is a durable delivery queue, not a
guarantee of inbox arrival or automatic successful retry. Real inbox,
replacement/revocation, current-inviter authority and recipient acceptance require
separate evidence from a passing provider-fake test. Simulation records its
isolated provider-effect receipt without deliverable codes, encrypted external
jobs or Live mail; it cannot borrow the real account-control flow.

### Account verification and recovery mail

Registration and later account-security requests use the same managed provider
boundary. A Live account transaction commits an expiring, single-use,
purpose-specific hashed token bound to the issuing mailbox and its encrypted typed
delivery job together. Verification additionally requires the matching signed-in
account; reset requires the current active account and unchanged issuing mailbox.
Recent repeated requests reuse the retained proof rather than invalidating its
link. An unavailable deployment does not create an inaccessible token or claim that
email was sent. Production reset-request responses are the same for known, unknown
and inactive addresses; development manual tokens are never a production fallback.

The existing bounded worker claims a queued job before provider work. Provider
acceptance is distinct from inbox delivery. Interrupted or ambiguous sends remain
durably unknown without automatic resend, even after the provider's idempotency
window expires. Terminal jobs clear encrypted send material. A later explicit
request may replace an old proof under the owning cooldown and revocation rules.
Enabling the shared mail flag can drain other eligible queued jobs: inspect the
global backlog and approved real-message budget before enabling; a successful
configuration or health check is not sender/domain ownership or inbox evidence.

New account links carry proof in an HTTPS fragment. Both browser security aliases
and reset entry capture it into an origin/purpose-bound volatile nonce before the
owning form or navigation consumes it. Scrub proof-bearing URL and router-history
state; retain no proof in persistent device storage, query-cache keys or journals.
Native intent rewriting uses the same validated continuation. Cold/mismatched
nonces ask for the original email. Bounded legacy query links remain readable, but
client scrubbing cannot erase their initial HTTP query ingress; new links must
remain fragment-only.

The registration screen directs the person to the **Verify email** button in
their inbox and offers a new email when needed. A valid link shows the
signed-in address and a single **Confirm email** action. The page consumes the
proof only after that action. **Reset password** opens a form for the new
password and its confirmation. Both forms carry the proof in memory. An
unusable link directs the person to reopen the original email or request a fresh
link.

Reset serializes with account, MFA challenge and session issuance. An old verified
password cannot create a later challenge after reset; MFA proof consumption and
session insertion commit atomically under the account-first lock order. Reset
revokes prior sessions/challenges without automatic sign-in or disabling MFA.
Account mail remains Live control-plane work: selected Simulation refuses account
issuance/consumption before credential access, captures only isolated provider
evidence where appropriate and excludes Live auth tokens/jobs from snapshots.
Real provider/inbox, universal-link entitlement and physical-device acceptance
remain separate deployment gates; local transport/SQL checks do not establish them.
