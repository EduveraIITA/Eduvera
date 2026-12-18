# ThatCampus product blueprint v2

Status: accepted living blueprint
Version: 2.0
Accepted: 16 October 2026
Supersedes: the archived September2026 v1 blueprint as the primary product and engineering authority

## 1. Product vision

ThatCampus is the living digital twin through which people understand and operate a campus.

It is not a traditional ERP that begins with a catalogue of modules and asks every institution to configure all of them. It models the real campus - its people, places, groups, resources, schedules, responsibilities, observations and decisions - and lets an institution activate only the capabilities it needs.

A single tutor and learner, a coaching centre, a college using gate entry, and a multi-branch school use the same conceptual foundation. Their screens, vocabulary, permissions, operating rules and enabled capabilities differ.

The product promise is:

> Create the part of your campus you need today. ThatCampus connects it to one trustworthy operating model and can grow with you from zero to the whole institution.

The public brand promise remains: **Not just any campus. That campus.**

## 2. Product constitution

> **Outside-in product rule:** Begin every substantial capability with a real person,
> their current responsibility, the situation they are in, the outcome they need and
> the simplest safe way to complete it. Define what they see, do, understand, recover
> from and hand off—including empty, failure and correction paths—before choosing APIs,
> schemas, automation or Model Core extensions. Backend architecture is then derived
> to support that reviewed experience while preserving authority, evidence, domain
> invariants and future growth; backend primitives must never dictate the user's
> mental model.

### 2.1 Model the campus, do not mirror bureaucracy

The model begins with real campus concepts and relationships. A room, class, learner, teacher, session, route and request are created once and reused wherever relevant. The product must reduce duplicate entry instead of reproducing paper departments on-screen.

### 2.2 Start anywhere, connect naturally

An institution may begin with one bounded use case: class attendance, student performance, examinations, gate entry/exit, timetable, communication or another supported capability. It is not forced through unrelated configuration.

When another capability is activated, ThatCampus reuses existing identities and relationships and clearly asks for only the missing information. It never creates a silent parallel class, learner or staff list.

### 2.3 Backend intelligence, domain-specific experience

The backend uses a digital-twin and agent-based architecture. The frontend never
exposes that machinery. Users see language and workflows native to their current
responsibilities and institution: Attendance, Exam, Class, Room, Staff, Transport,
Request and Operating rules. They do not choose a job-title portal to reach them.

The model is the campus operating thread, not a reporting copy beside the product.
Every person who acts in ThatCampus or through an approved external channel is linked
to a stable digital human agent. Their intent enters the model as a typed command or
observation, is executed by the authoritative domain under current authority and
rules, returns as a correlated outcome, and may create owned work for the next human,
team, device or software agent. Domain screens remain simple and familiar; this
agent-to-agent coordination is backend architecture.

The coordination model is event-reactive. Accepted domain events match explicit,
effective-dated subscriptions and create durable reactions for eligible agents. Those
agents communicate through typed operational messages, contribute observations or
issue commands; domain outcomes may trigger the next reaction. Sender, recipient,
owner, delivery, acknowledgement, response, correlation, causation, authority,
Operating-rule version, expiry, escalation and correction remain connected. These
messages may be rendered as requests, tasks or external-channel prompts, but they are
not the AI chat transcript and they do not bypass domain authority.

### 2.4 Precise truth and visible uncertainty

Expected, observed, accepted and derived states are distinct. Missing data is not a negative fact. A gate scan is not classroom attendance. Message delivery is not acknowledgement. A completed task is not proof that a physical event occurred.

### 2.5 Authority is explicit and purpose-specific

Accounts, job titles and contact details do not grant universal authority. Capability, scope, dates, delegation, revocation and current context determine what an actor may do.

### 2.6 Automate burden, not judgment

Routine safe actions should happen automatically when an authorized administrator has activated a bounded Operating rule. The rule states timing, scope, fallback, explanation, audit and correction. Authority, consent, safeguarding outcomes, financial reconciliation and physical handover remain governed by explicit domain rules and human responsibility.

### 2.7 One product, composable capabilities

Capabilities share a core identity, context and event model, but each domain owns its semantics and state machine. ThatCampus is neither a bag of disconnected mini-apps nor a universal low-code platform.

### 2.8 Preserve human-scale operation

Manual, assisted, paper-backed and offline participation are valid paths. The platform supports real campus work; it does not require every learner or guardian to own a phone.

Owner clarification, 25 October 2026: model detail must not become mandatory human
interaction. Digitise only the detail needed for a real decision, coordination,
accountability or required evidence. Before adding an action, identify the work,
time or repeated decision it removes and who must supply the information. Prefer
reusing authorised existing sources, stable arrangements, bulk actions and exception
reporting over repeated person-by-person confirmations. People must not maintain a
fictional complete campus merely to use one capability. Missing detail may remain
unknown; estimates stay labelled and cannot stand in for consent, payment or
physical evidence. More granular workflows remain available only where the campus's
actual operating need justifies their interaction and configuration cost.

### 2.9 Keep the living development campus until market release cleanup

During product development, Cambridge International School (`cis`) is ThatCampus's
wholly synthetic reference campus. Its broad campus replica and configured simulated
human participants are retained in version control and may evolve as new capabilities
need realistic people, spaces, schedules, resources, rules and coordination to act
against. This reference campus is part of the development and sales-demonstration
strategy; it is not temporary scratch data and must not be silently removed from a
shared development branch.

Synthetic provenance remains explicit. Simulated actors are restricted to Cambridge,
use ordinary authenticated domain and Model Core paths, and cannot manufacture real
evidence or contact external parties. Hosted enablement requires an environment-
specific safety contract. When the owner explicitly requests **clean for real market
release**, release artifacts may exclude the actor harness and synthetic fixture while
the reusable Model Core, Campus View and isolated what-if runtime remain product
capabilities. Until that decision, preserve the full implementation and record any
runtime exclusion as an open deployment boundary rather than deleting its source.

### 2.10 One authoritative campus, transient Simulation forks

ThatCampus has one authoritative Live campus environment. An authorized user may
fork its digital-twin state into an isolated, optionally time-bounded Simulation
environment:

- **Live** uses the real clock, real actor endpoints and authoritative domain APIs.
  Its events, observations, commands and outcomes can change campus operation.
- **Simulation** is a transient fork of a privacy-minimized point-in-time snapshot
  into a run-scoped
  namespace with a virtual clock, run-local actor counterparts, snapshot/fake domain
  executors and sink-only effects. It can never write, message or authenticate into
  Live.

Simulation is a product capability for every institution, not a second permanent
platform, onboarding mode or Cambridge-only feature. An administrator starts from the institution's
current digital-twin state; ThatCampus automatically copies the eligible topology,
actors, plans, effective rules and configuration required by registered scenario
adapters. The institution does not recreate its people or timetable. Missing modelled
behaviour remains visibly unsupported or unknown unless an approved, versioned
scenario policy supplies it; the core never invents a person's intent.

The server contributes one canonical Simulation workspace for every active institution
administrator without checking an institution code, demo identity or development
flag. A newly onboarded institution therefore sees the capability immediately, while
the workspace truthfully explains when a timetable, eligible target or domain adapter
is still needed for a particular run. Cambridge uses this exact product path; its
separate actor harness remains development conformance tooling and has no product
navigation contribution.

The selected execution context is application-wide. An authorized user operates the same
ThatCampus application, routes, navigation, modules and domain language in Live and
Simulation. Live retains the established blue application palette. Simulation changes
the complete application theme to the reviewed warm amber palette, including canvas,
surfaces, actions, borders and focus treatment; it must not add a floating environment
pill over account or profile controls. Simulation exposes its virtual date/time and a
clear switch back to Live in its owning workspace without becoming a separate mini-app.

Today, timetable, attendance, Messages, Requests, Campus View, KPIs and every other
enabled module resolve through the same domain contracts against the environment held
by the server-authoritative user session. They must all read and write one selected
Live or run-scoped Simulation state and clock. The browser cannot select an
environment by supplying a date, route parameter or caller-controlled header. An
environment switch clears or partitions caches and realtime subscriptions before the
same screen is rendered from the new environment.

Both baseline and editable scenario runs may continue indefinitely until stopped,
or end at an optionally specified virtual instant. Retention is separate from run
duration and applies to ended worlds under the reviewed resource policy. Neither
the fork's data nor its actions become
Live campus truth. A scenario result may later be used to prepare a reviewed Live
draft, but that is a new authorized Live command with fresh rule, authority, revision
and invariant checks—not a merge of environments.

During incremental development a domain with no scenario adapter fails closed and is
reported as an implementation gap; it must never fall back to Live data. That state is
not acceptable release parity. Production acceptance requires a snapshot, read,
command and projection adapter for every module enabled for that institution so the
whole familiar application remains operable in Simulation.

Simulation must evolve with the platform. Every change to an operational capability,
schema, worker, permission, rule, effect, artifact or projection includes the matching
Simulation adapter and tests in the same delivery. Version/conformance checks block
stale coverage; an agent must not defer that work and still report the platform
feature complete. Missing behaviour is an explicit product gap, never a Live fallback.

The Cambridge Campus Lab is a separate development conformance harness around a
synthetic fixture. It is not imported by product composition, contributes no product
route, cannot bind a normal product session and cannot act as a Simulation provider.
Its control flow forces the invoking product session back to Live before exercising
the guarded fixture. Cambridge administrators use the same `/more/simulation`
workspace, transient-run catalogue, snapshot adapter and execution-environment
contract as every other institution. The fixture remains only to test conformance;
it grants no Cambridge-specific product behavior.

## 3. Who the product serves

### Institution shapes

- individual tutor or one-room learning group;
- school or preschool;
- coaching centre or test-preparation institute;
- college or training provider;
- multi-campus institution or education group.

Institution shape is configuration and capability context, not a forked product.

### People and operating responsibilities

- institution administrator: creates and configures the digital campus, accounts, roles, integrations and Operating rules;
- principal/operations lead: owns daily operational outcomes and exceptions within assigned scope;
- teacher/instructor: operates assigned classes, sessions, attendance, learning and communication;
- office/reception operator: coordinates requests, records, arrivals, departures and assisted paths;
- examination/academic operator: prepares and runs assessments under configured governance;
- accounts operator: manages financial records under specific permissions;
- transport/gate/care operator: uses narrowly scoped operational views;
- guardian/learner: sees and acts only within explicit relationships and permissions;
- ThatCampus support/operator: time-bound, purpose-specific, audited access only.

One person may hold multiple effective-dated assignments. The application composes
their current work and available areas in one stable shell; it does not require a
Teacher, Principal, Gatekeeper or Administrator portal choice. Each command still
retains and rechecks the distinct assignment, scope and authority that permits it, so
composition never silently merges authority.

## 4. The campus model

The model has five layers.

### 4.1 Campus world

Typed, authoritative domain records represent institutions, campuses, spaces, people, cohorts, resources, devices, schedules, sessions, activities and service contexts.

### 4.2 Observations

An observation records what an identified human, device or integration reported; where/when it was observed and received; the evidence/source; and its schema. It does not become accepted truth merely because it was captured digitally.

### 4.3 Accepted campus state

Domain services validate observations and commands against current authority, rules, revisions and invariants. Accepted decisions update authoritative domain records. User-facing projections are derived from those records.

### 4.4 Agents and authority

Humans, teams, registered devices, approved integrations and bounded software agents can propose or issue commands. Each acts through explicit capability and scope. “Agent” does not mean “AI”; deterministic software automation is preferred for routine operations.

Agents react to immutable campus events through explicit subscriptions. A human agent
reacts through the relevant campus workflow; a team owns a queue but a concrete actor
signs the response; a device or integration reacts only within its registered
capability; and a software agent acts only at its configured autonomy level. A
subscription makes an agent eligible to react—it never grants authority.

The core does not hard-code an agent's operating behaviour and no agent adapts its own
production behaviour. Goals, subscriptions, reactions, recipients, timing,
escalation, autonomy, permitted tools and optional model/context policy come from
validated, versioned, effective-dated institution configuration and Operating rules.
An agent may propose a change but cannot activate it; an authorized administrator must
review, rehearse and publish a new version. Code retains domain invariants and
non-weakenable safety/privacy floors. Missing configuration means no automation, not a
hidden default.

### 4.5 Commands and outcomes

Actions flow back into the campus as typed commands. An accepted command can create a task, message, schedule change, device instruction or other domain outcome. Delivery/readiness and physical execution remain distinct until later evidence closes the loop.

Every material hand-off is durable: initiator, intended recipient/owner, authority,
scope, plan/effective time, rule version, delivery, response, decision, execution
outcome, correction and provenance remain connected. This evidence depth must support
complex campus management even when ThatCampus deliberately avoids ERP-like setup
screens and terminology.

Granularity is purpose-bound. The model should capture enough event, relationship and
message detail to coordinate, govern, explain and later simulate campus operation, but
must not infer private human intent, present sparse observations as continuous
location, or collect/retain data merely because a digital twin can represent it.

The normative technical contract is [Campus digital twin and agency architecture](CAMPUS_DIGITAL_TWIN_AND_AGENCY_ARCHITECTURE.md).

### 4.6 Campus View and versioned spatial visualization

Campus View is a first-class, read-only administrator capability. Its mobile 2D
scene projects stable campuses and spaces together with explicitly separated
scheduled context, source-bearing observations, accepted records, unknown state and
contradictions. It is available directly from administrator navigation and remains
useful without any development simulator.

The initial scene may use a deterministic schematic generated from configured spaces
and must say that it is schematic and not to scale. Surveyed geometry, floor plans,
coordinates, sensor placement and rendering metadata belong in a separate versioned
visualization projection keyed to model identities. A future richer 2D/3D interface
uses the same contract; neither the current nor future view is a second source of
truth or may imply continuous knowledge of a person's location from schedules or
sparse observations.

The owner's 25 October direction advances that richer presentation into a
programmable 2.5D virtual campus. Administrators draft from licensed images, open
map geometry or manual drawing, correct asset placement and place links, then
explicitly review and publish a member-visible scene. Source imagery stays private;
AI-proposed geometry is never verified topology, occupancy or an indoor plan. The
owning contract is [Programmable virtual campus](CAMPUS_VISUAL_SCENES.md); delivery
and Simulation acceptance are recorded separately from this direction.

The read-only operational measurement contract for this surface is [Campus View
operational KPIs](CAMPUS_VIEW_OPERATIONAL_KPIS.md). It keeps expected, observed,
accepted and unknown evidence separate; forbids inferred occupancy and opaque
health scores; and defines bounded live and one-year historical views that link
back to the owning domain action.

## 5. Model-core separation

The detailed implementation contract is [ThatCampus Model Core
blueprint](THATCAMPUS_MODEL_CORE_BLUEPRINT.md). It defines the core capabilities,
primitives, domain-adapter boundary, configured reaction runtime, simulation contract,
failure semantics and acceptance gates. Its domain-neutral realm, environment-qualified
identity, semantic-catalogue and extension rules are defined by the accepted [universal
institution model](UNIVERSAL_INSTITUTION_MODEL.md).

The bounded operational specialization for transient baseline-versus-alternative
planning and future KPI ranges is [Campus scenario simulation](CAMPUS_SCENARIO_SIMULATION.md).

The Campus Model Core is a separate backend module with versioned ports, APIs and events. It owns cross-domain identity, temporal relationships, normalized observation/command envelopes, agent authority evidence, coordination hand-offs and projections. It mediates the operational thread between agents and domains; it is not an after-the-fact analytics mirror.

It does not own attendance decisions, timetable validity, finance allocation, examination rules, communication consent, safeguarding outcomes or user interface composition.

Rules:

- frontend features call their domain APIs, never the model-core database;
- domain modules keep authoritative tables and invariants;
- model-core persistence is private to its module;
- accepted domain events update connected projections idempotently;
- model providers use the same authorized application tools as any other channel;
- no generic graph/EAV editor becomes the product data model.

## 6. Capability activation: zero to n

### 6.1 No mandatory full-campus onboarding

Account creation produces a stable account identity and a private provisional administrator
context. It does **not** require the person to classify themselves as a school, college,
coaching centre or other organisation, enter a campus name, complete organisation
verification, or choose a permanent product edition.

The first product question is purpose-first and multi-select: **What would you like
ThatCampus to help you run?** The user may choose one or several outcomes. Their choices
prioritise the first journey and its missing prerequisites; they never hide, disable or
permanently scope the rest of ThatCampus. Every supported capability remains available to
add later to the same connected campus.

After purpose selection, one resumable [first setup](PROGRESSIVE_CAPABILITY_ONBOARDING.md#61-one-first-setup-for-each-new-workspace)
offers shared institution and locale preferences and relevant education defaults.
It supports mixed models and site-specific settings. The chosen operation determines
which details are needed before it can run.

The platform creates its stable internal realm/workspace identity without asking the user to
invent a public-facing name. It requests a campus or institution display name only when that
name has a concrete use, such as inviting other people, issuing an outward-facing record,
adding another location, configuring branding or beginning organisation verification.
Previously entered people, places, schedules, rules and evidence are reused rather than
entered again.

Organisation verification is a progressive trust task inside the working application, not a
gate to private core operations. It may gate an explicitly trust-sensitive action such as a
verified organisation claim, claimed domain/SSO, regulated payment or approved external
integration. The boundary must explain why verification is needed without invalidating work
already completed. Account/session security remains separate from organisation verification.

The user selects first outcomes, not an implementation checklist or an exclusive module.

Examples:

- **Take class attendance:** create/import learners, one class, assigned teacher and attendance method.
- **Manage examinations:** create/import learners, academic grouping, subjects, examination cycle and responsible staff.
- **Track gate entry:** create/import people, gate, approved capture method and exception owner.
- **Run one teacher's class:** create teacher, learner group and schedule only as needed.

The full interaction contract, exact progressive-campus promise and acquisition-to-first-value
story are defined in [Progressive capability onboarding](PROGRESSIVE_CAPABILITY_ONBOARDING.md).

### 6.2 Shared prerequisite resolver

Each capability declares typed prerequisites. The resolver classifies them as:

- already available and reusable;
- required now;
- optional enhancement;
- conflicting/duplicate and needing review;
- unavailable because of authority or institution rules.

The UI asks for missing prerequisites inside the selected domain journey and shows why each is needed. It does not redirect to a generic setup maze.

### 6.3 Connected identity and duplicate prevention

Names and phone numbers never automatically merge people. Imports and module activation search stable institution-scoped identities and present reviewable match evidence. Duplicate candidates remain unresolved until an authorized person chooses to link or keep separate.

### 6.4 Capability packs

A capability pack contains:

- domain feature flag;
- prerequisite schema;
- optional responsibility/role templates and permissions;
- eligible Operating rule types;
- required states/fallbacks;
- Today, Work and Areas contributions;
- data/export contract;
- activation and deactivation checks;
- acceptance scenarios.

Packs compose around the shared campus model. They do not create separate tenants or duplicate person/class stores.

## 7. Institution setup as a digital-campus builder

Setup should feel like bringing the institution into focus.

The administrator can configure:

1. institution identity, locale, timezone and terminology;
2. campuses/branches and virtual contexts;
3. buildings, floors, rooms, gates, labs and bounded resources;
4. people, accounts, roles, assignments and teams;
5. academic/program structure, classes/cohorts, subjects and terms;
6. schedules, services, devices and integrations;
7. enabled capabilities and Operating rules.

Readiness is computed per enabled capability. An empty resource catalogue does not block attendance. A one-teacher institution is not “20% complete” because it has no branches or transport.

The setup experience uses a connected campus overview, progressive disclosure and contextual completion. It must not become a dashboard of arbitrary percentage scores or a collection of unrelated forms.

Owner clarification, 21 October 2026: ground-up campus building and starting with
one subsystem remain equal entry intents into this same model. Whole-campus
guidance can be paused or reordered as soon as a chosen operation is ready. Adding
another capability reuses accepted identities, context and history; it must not
require restarting setup. Readiness is specific to the requested operation, actor,
scope and effective rules, not a campus-wide record count. Applicant/join entry is
separate from founding a campus and cannot grant administrator authority. The
delivery contract is [End-to-end campus workflows](END_TO_END_CAMPUS_WORKFLOWS.md).

Detailed topology decisions live in [Institution and campus replica model](INSTITUTION_CAMPUS_REPLICA.md); that document is a domain projection of this blueprint, not the product architecture itself.

## 8. User experience architecture

The normative interaction and workflow contract is [ThatCampus operating
experience](THATCAMPUS_OPERATING_EXPERIENCE.md). It translates the hidden model and
agent runtime into responsibility-appropriate campus language, attention, automation
explanations, domain workspaces and acceptance scenarios. The application-composition
contract, neutral routes and first proof journey are defined by
[Responsibility-composed application](RESPONSIBILITY_COMPOSED_APPLICATION.md).

### 8.1 One stable responsibility-composed shell

Every authenticated person uses the stable **Today / Work / Areas / More** shell.
Its positions do not vary by job title or reorder when events arrive. Current
responsibilities, relationships, authority, capability readiness, owned work and time
determine the content and domain entries within those destinations. Roles are optional
assignment templates, not navigation modes. A campus/scope selector appears only when
it materially changes the records in view; there is no role or portal selector.

Today is the personal campus-at-a-glance view of current and upcoming connected
activity and meaningful daily priorities. Work is the complete unresolved inbox of
owned responsibilities and outgoing waits. When both show the same obligation,
they reference the same source and outcome. Areas provides the regular domain
workspaces; More houses lower-frequency configuration and administration. See the
19 December owner direction in the operating experience contract.

Domain workspaces use neutral canonical routes rather than persona-prefixed route
trees. During a bounded migration an old bookmark may redirect one way to the
canonical route, but it cannot remain a second configured experience, authority path
or editor. Administrator membership never implies Principal, teaching or other
operating responsibility.

### 8.2 Domain-native screens

Each screen answers:

- what is this;
- what is its current, truthful state;
- what requires this user's attention;
- what is the one primary next action;
- why did an automatic action happen;
- where can it be corrected or escalated.

### 8.3 Apple-inspired interaction principles

- one clear heading and hierarchy;
- direct manipulation where appropriate;
- progressive disclosure instead of simultaneous decisions;
- restrained motion with purpose and reduced-motion support;
- generous space, readable type and consistent touch targets;
- familiar controls and predictable back behavior;
- no decorative counts, fake urgency or unexplained badges;
- no overflow, clipped controls or desktop forms compressed onto mobile.

### 8.4 Connected but not generic

Cross-domain context appears inside the task that needs it. A class page may show today's room and attendance state; it does not expose a graph browser. A learner profile may show current enrollment, attendance and exam context; it does not become an unbounded super-record.

### 8.5 State completeness

Every operational flow defines loading, empty, unavailable, unauthorized, draft, pending sync, submitted, accepted, corrected, disputed, failed, archived and offline behavior where applicable.

## 9. Operating rules and bounded autonomy

Operating rules are institution-owned, versioned instructions for routine platform behavior. They are not school policy documents, and they are not configured separately on every record.

Rules cover supported choices such as timing, capture window, automatic finalization, reminder/escalation, fallback, retry and assignment. Each rule exposes affected scope and examples before activation.

Autonomy levels:

- observe and explain;
- recommend;
- prepare a reversible action;
- execute a routine reversible action under an active rule;
- request an authorized human decision;
- coordinate but never decide a human-only/physical outcome.

Every automatic action retains trigger, rule/version, actor, target, result, explanation and override/correction route.

## 10. Core domains

### 10.1 People, enrollment and authority

Owns local identity, contact endpoints, relationships, enrollment, staff assignment, role/capability grants and lifecycle history. Students can exist without software accounts. Admin and Principal are distinct assignments.

### 10.2 Campus topology and resources

Owns campuses, spaces, operational resources and dated placements. It is not a facilities-management or asset-accounting suite.

### 10.3 Calendar, timetable and daily plan

Owns terms, closures, schedules, sessions, events, dated changes, rooms and responsible staff. View and edit occur in one coherent time-based experience; duplicated Calendar/Planner/Timetable concepts are avoided.

Owner clarification, 20 October 2026: scheduling is activity- and person-based, not
a student planner plus a separate staff/guard planner. One foundation represents
people/groups, purpose, time, places/resources and participation expectations.
Academic class/term/subject rules are a typed specialization, not prerequisites for
every duty, training or meeting. Other owning planning domains keep their invariants
and authoritative editor while contributing through the shared neutral occurrence
contract. The transformation and compatibility gates are defined in
[Activity scheduling and attendance](PEOPLE_SCHEDULING_AND_ATTENDANCE.md); they are
requirements, not claims of delivery.

### 10.4 Attendance and presence

Supports institution-configured modes: scheduled subject/session attendance, daily class attendance, campus entry/exit presence or combinations with clear semantics. Capture can be staff, QR, registered device, reviewed camera assistance, office or paper. No method silently proves another context.

Attendance uses one person + participation context + occurrence/window foundation
across eligible campus people. Do not build Student versus Staff attendance engines
or require app accounts for passive participants. One responsibility-scoped
workspace and shared register/evidence/correction lifecycle retain typed eligibility
and context rules. Activity participation, gate presence, work completion and physical
handover remain distinct facts. This is the same Digital Twin command/observation,
domain-outcome and isolated Simulation architecture, not a parallel ERP subsystem.

### 10.5 Learning, assessment and examinations

Owns subjects, learning work, assessment definitions, exam cycles, marks/results, grading configuration, moderation/publication and learner/guardian views. Institutions may activate this without other operational modules.

### 10.6 Requests, communication and action inbox

Owns domain requests, delivery, acknowledgement, responses, assigned work and closure. The action inbox surfaces real unresolved work; menu indicators are derived from actionable items, not dummy or historical counts.

### 10.7 Gate, departure and transport

Owns distinct arrival, departure, trip and handover contexts. Device evidence, readiness, authority and execution remain separate.

### 10.8 Finance

Owns obligations, line items, payment, allocation, receipt, reversal/refund and reconciliation. Payment-provider success is not ledger reconciliation.

### 10.9 Restricted care and safeguarding

Owns narrowly scoped cases, responsible handlers and outcomes. Public/cross-domain projections contain only minimal neutral references.

### 10.10 Assistant and channels

ThatCampus Assistant answers and completes supported work through authorized domain APIs. In-app conversation uses A2UI for structured input, results and exact human approvals. The Campus Model Core and owning services retain authority. Web, Telegram and future providers share the same capability contracts and recheck current scope for every turn.

### 10.11 Full campus lifecycle and service workflows

The owner's 21 October 2026 direction includes all 22 Riverview acceptance
journeys: application/admission through daily learning, changes, money, private
support, clubs/events/visits, campus services, placements, responsibility takeover,
completion and oversight. This expands target delivery scope; it does not claim
that the existing enrollment, request or event records already implement those
journeys. It supersedes the earlier parked pre-admission scope limit.

Extend existing domain owners and introduce bounded Admissions, mentoring-plan,
Placement, Financial Aid, Facilities, Resource Loans and Completion/document-family
owners where truth is currently absent. Reuse canonical people/groups/places,
scoped authority, artifacts, scheduling, Finance and Model Core coordination ports.
Do not turn topology into maintenance ERP, restricted care into general mentoring,
or Core/Requests into a universal writable business-case engine. Typed learning
offerings and concurrent course enrollment extend, rather than corrupt, retained
school class placement. New capabilities must include themed progressive entry,
multi-person handoff, correction/closure and same-application Simulation evidence.
The boundaries, dependency sequence and all-story acceptance gate are specified in
[End-to-end campus workflows](END_TO_END_CAMPUS_WORKFLOWS.md).

## 11. Data and engineering architecture

- TypeScript/NestJS modular monolith initially;
- PostgreSQL authoritative relational data;
- transactional outbox and idempotent consumers;
- explicit module ports and forbidden-dependency tests;
- tenant and authority checks at API and database boundaries;
- realtime as an update channel, not a state store;
- workers for asynchronous delivery, projection and scheduled rules;
- object storage for controlled files/evidence;
- connector adapters with declared authority, schema, health and retry;
- AI provider abstraction with no unrestricted data/tool access.

Use typed relational tables for important identity, time, state, money and authority. JSON is reserved for validated, versioned payloads and bounded metadata.

## 12. Security, privacy and trust

- least privilege and purpose-specific access;
- no cross-tenant identity merging or relationship;
- source/freshness visible for operational evidence;
- data minimization by domain and projection;
- current revocation checked before consequential execution;
- immutable ordinary audit with lawful retention/redaction workflows;
- manual/offline fallbacks with visible pending/conflict state;
- no required biometrics or student phone for core participation;
- no AI-generated factual or authority record;
- public demo isolated from production tenants, credentials and external side effects.

## 13. Product intelligence

AI and deterministic software agents use permission-scoped domain tools. They may retrieve, summarize, explain, draft and perform specifically classified routine actions. Consequential writes use deterministic review/authorization contracts.

The platform must remain usable when the model provider is unavailable. Model responses are not audit evidence; app-generated command receipts are.

## 14. Delivery strategy

Transformation occurs in vertical slices that preserve the current working app.

### Foundation 1 - Model boundary

Create the separate model-core contracts/module, dependency guards, canonical entity/relationship spine and event projection without changing visible behavior.

### Foundation 2 - Campus topology

Connect campuses, spaces, resources and dated staff/class placement through domain APIs and a usable institution-setup experience.

### Foundation 3 - People and authority

Complete person/enrollment lifecycle, explicit admin versus Principal responsibility,
account invitations, generalized scoped responsibilities and authority projections.

### Foundation 4 - Responsibility-composed application

Replace persona portal selection with one Today / Work / Areas / More shell and
neutral routes. Compose it from effective responsibilities and real domain
contributions, proving one person can teach a class, maintain a lab and hold a timed
gate duty without parallel accounts, portals or editors. Remove the legacy route,
navigation and implicit-authority architecture after parity rather than retaining it
behind a feature toggle.

### Connected operation 1 - Timetable to attendance

Make schedule/session/room/teacher relationships drive the correct attendance mode and actionable state while preserving corrections, offline capture and operating rules.

### Connected operation 2 - Requests and communications

Connect leave, substitutions, notices, follow-ups and real menu attention indicators through actual unresolved work.

### Connected operation 3 - Gate/transport/departure

Implement observations, authority, readiness, contradictions and human-owned physical outcomes behind a separate acceptance gate.

### Breadth - Examination, learning and finance

Activate each domain on the shared model without making another domain a prerequisite unless the workflow truly depends on it.

### Scale - Integrations and multi-campus

Add validated connectors, capability profiles, group-level context and operational scale only after tenant, recovery and domain acceptance evidence.

## 15. Release and evidence rules

A feature is not complete because its screen renders. Required evidence is proportional to risk and includes:

- schema/invariant/concurrency tests;
- permission and tenant-isolation tests;
- domain API and event contract tests;
- focused UI interaction/accessibility/responsive tests;
- failure, stale, duplicate, offline and correction paths;
- preview health and user validation for substantial UI work;
- hosted build/deployment evidence where a release is claimed;
- real workflow acceptance for physical or institutional claims.

Test suites should avoid repeated expensive mounts while retaining distinct observable behavior, as recorded in the implementation plan.

## 16. Product measures

Measure whether the twin reduces operational burden and improves closure, not how many modules are enabled.

Primary measures:

- time from account creation to first real completed workflow;
- repeated data entry avoided through reused campus identities;
- staff interactions per completed workflow;
- actionable exceptions resolved within their operating window;
- automatic actions completed without correction, grouped by rule/version;
- unresolved contradictions and time to responsible ownership;
- user-reported clarity and confidence;
- capability activation and expansion without duplicate data;
- tenant isolation, recovery and audit correctness.

Avoid vanity totals, fake unread numbers and inferred completion.

## 17. Non-goals

- forcing a complete institution setup before first use;
- copying a generic ERP menu/module structure;
- creating a portal, route tree or navigation configuration for every job title;
- keeping legacy and responsibility-composed experiences as selectable alternatives;
- exposing the twin as a graph editor;
- supporting arbitrary administrator code or workflows;
- treating AI as a school administrator;
- manufacturing observations or resolving unknown state;
- replacing every specialist system immediately;
- continuous child surveillance;
- making UI redesign a prerequisite for backend transformation.
- requiring a 2D/3D campus renderer before the operational model is useful.

## 18. Blueprint governance

This Markdown file is the living product blueprint and is version controlled with the implementation. Material product decisions update this file or a linked normative companion in the same change.

Earlier blueprints are archived provenance, not current authority. A historical
constraint remains binding only where v2 or a linked current domain contract
explicitly retains it. See the [documentation recovery record](../VERIFICATION.md#documentation-recovery)
for the original sources; do not restore them as competing active contracts.

The current delivery state, verification evidence and unresolved acceptance gates live in [Implementation plan](IMPLEMENTATION_PLAN.md). Proposed target architecture must never be reported as implemented until that plan records verified evidence.
