# Operating rules inventory

13 October 2026. Operating rules describe how the application behaves, not the
school's academic policies, published governance documents or employee entitlements.
The admin entry point is Institute settings → Operating rules.

## Centralized editable rules

| Category | Controls | Existing enforcement |
| --- | --- | --- |
| Event attendance | Institution observation hours before/after a session and optional campus override | Active-admin authorization, revision checks and audit; the event register and participation capture use the same effective rule |
| Leave cover | Automatic resolution enabled, deadline, fallback kind/label, responsible staff | Staff operations coverage rule and resolution engine; existing revision and authorization checks |
| Departure & transport | Enabled arrangements, same-day change cutoff, location retention and stale-location threshold | Departure coordination policy API and journey/location workflows |
| Messaging | Student/parent direct messaging and group replies, attachments, communication hours | One institution-scoped Operating Rules writer and current relationship-based access checks; automatic retention is unavailable |
| Daily attendance | Institution submission deadline and optional campus override | Daily class register Work, escalation and legacy reminder scan use the same deadline |
| Event operating windows | Entry opens 0–168 hours before; staff entry/locking closes 0–720 hours after | Event detail, register capabilities, write gates and Requests projection use the same stored rules |
| Journey window | Boarding lead time 0–240 minutes; duty changes close at that boundary | Server journey controls/duty-swap gates and UI availability use the same calculation |
| Messaging limits | Edit window 0–60 minutes (zero disables); attachment size 1–10 MB | Message API publishes editable-until; server enforces edit and upload limits |

Editors use the existing domain APIs rather than a generic unvalidated settings
blob. Register screens no longer edit institution rules. Staff entitlement settings,
transport setup and messaging privacy help link to the central editors.
Messaging policy reads use the signed-in selected institution; reads never create
configuration. The category editor is the only writer and requires both workflow
and domain revisions. There is no separate writable chat-policy endpoint/editor.

In **Campus setup**, **Campus rules** opens the selected active campus. The
term and attendance editors keep that campus in view throughout review and
saving. Staff appointments list only their authorized rule types and campuses.
Event observation settings still require institution administrator access.

## Campus QR check-in windows

Institution administrators open **Operating rules → Campus QR check-in** to set
the minutes before and after a scheduled class that a student may check in.
Staff with **Manage campus QR check-in windows** open **Areas → Timetable →
Campus rules** and can save windows for their assigned campuses. Every campus
follows the institution default until an authorized person saves a local
window. Selecting **Use institution default** restores inheritance without
deleting the prior revisions. Existing check-in evidence retains its original
admitted window and campus rule revision.

The server resolves the campus from the authorized effective period's canonical
room or its dated primary class placement. Missing or inactive campus context
uses the institution default. Scheduled wall times keep the institution schedule
time zone. Enrollment, retained roster, QR authorization, challenge expiry and
evidence review still use the existing attendance owner. This setting covers
student QR for scheduled classes. Reminder timing, reports, finalization,
other attendance paths and campus term dates retain their current owners.

Migration 313 uses a typed, append-only campus rule history rather than a copy of
the institution settings. A composite foreign key binds each revision to its
institution. The writer serializes the revision check with institution rule saves,
audits the exact change, and returns the same receipt for the same actor, request
and reviewed values. This keeps the change and its recovery atomic.
[PostgreSQL 17 row locking](https://www.postgresql.org/docs/17/explicit-locking.html).

## Campus event attendance windows

Institution administrators can open **Operating rules → Campus event
attendance**. Staff with **Manage campus event attendance windows** can open the
same controls in **Areas → Timetable → Campus rules** for each appointed campus.
The setting changes when assigned staff can enter event attendance and how long
they have after a session to finish or lock its register. **Use institution
default** restores inheritance. Editing the rule grants no access to the event
or its register.

The server uses the session's saved place or the event's saved place when the
session inherits it. Without a linked active campus, the institution default
applies. Event details, register permissions, entry and lock commands, and Work
use the same revision lookup. Work also uses that location to filter event
register tasks and label their saved campus and room. Registers without an
active linked campus remain visible in each eligible branch view. The filter
does not change event or register access, or scope event-wide duties.
Event assignments become effective on the
institution’s local date, including when the database server has already
rolled into another day. The allowed time of the underlying observation,
existing event assignments, consent, checkout and administrator correction
remain governed by their current rules. Changes do not rewrite recorded
attendance. Clients recheck current rules on refresh and before a new command.

The writer checks both reviewed revisions under the institution lock, stores
an exact retry receipt and appends an audit event. The resolver uses the latest
revision even when that revision restored inheritance. [PostgreSQL row
locking](https://www.postgresql.org/docs/17/explicit-locking.html) · [Lateral
table expressions](https://www.postgresql.org/docs/17/queries-table-expressions.html).

Institution administrators open **Operating rules → Campus event observations**
to set when the observation itself can have occurred. Staff explicitly appointed
to **Manage campus event observation windows** find it under **Areas → Timetable →
Campus rules** for the named campus. The appointment is checked before reads,
writes and receipt replays. It cannot edit institution defaults or record
attendance. The saved session or
inherited event location selects the branch. With no active campus override,
the register uses the institution hours. This independent setting neither opens
the register early nor changes the deadline for staff to finish entry. Delegated
register-window permission does not include management of observation evidence
rules. The register shows the effective hours and the server records the applied
institution and campus revisions with accepted observations.

Migration 326 adds separately revisioned campus observation overrides. Migration
327 permits the distinct action in campus-scoped roles. The
same school lock serializes resets and saves with changes to the institution
default and attendance admission. A reset keeps the earlier rule and accepted
attendance evidence.

The register uses the linked session campus’s current time zone for observation
entry and history, with the institution time zone when a campus cannot be
resolved. History distinguishes the time of a changed check-in or check-out
from the time the record was saved. The visible UTC offset and the source's fractional
precision keep the instants unambiguous. If a local clock time occurs twice,
the recorder chooses the earlier or later occurrence using the displayed UTC
offsets. A skipped local time must be corrected. The owning service still
checks the submitted exact instant against the observation window. Older
history responses display in UTC.
[ECMAScript date and time formatting](https://tc39.es/ecma402/#datetimeformat-objects) ·
[Clock time and ambiguity](https://tc39.es/proposal-temporal/docs/timezone.html#ambiguity-due-to-dst-or-other-time-zone-offset-changes).

## Campus daily register deadline

Administrators can open **Operating rules → Campus daily register deadline**.
Staff with **Manage campus daily register deadlines** can set or restore the
deadline in **Areas → Timetable → Campus rules** for their appointed campuses.

For **Once per class day** attendance, the class’s dated primary campus decides
which override applies. The institution calendar still determines the register’s
date. An override is a local time at the appointed campus. With no active
primary campus or override, the institution time and deadline apply. Teacher
Work uses the submission time. The institution’s existing reminder and
escalation delays run from that same instant. The change governs future
attention and scan decisions. Staff can still submit after the deadline.
Scheduled subject registers and automatic finalization retain their current
rules. Existing canonical register sources keep their existing reminder owner.

Work uses that class’s dated primary campus for the daily register task.
A subject register uses the effective lesson’s linked room and falls back to
the class’s dated primary campus when the lesson has no room. Completion
messages use the same register source. Unknown locations stay visible in
each eligible campus view. Daily Work displays the class time in the
institution time zone. A campus cutoff continues to determine when that
register becomes due. Filtering leaves register authority and the ownership
of reminder delivery intact.

The setting records both reviewed revisions and time zones. The database
compares timestamps rather than local clock strings and the outbox retains the
deadline and campus revision used at admission. [PostgreSQL date and time
operators](https://www.postgresql.org/docs/17/functions-datetime.html#FUNCTIONS-DATETIME-ZONECONVERT).

## Platform-owned configuration and protected invariants

| Area | Behaviour / source | Current ownership / gap |
| --- | --- | --- |
| Register continuity | Signed roster snapshot, replay/expiry, observation vs receipt, correction provenance | Attendance services; safety constraints, not unrestricted admin switches |
| Event workflow | Publication, consent and cancellation lifecycle restrictions | State invariants remain enforced; configurable timing above does not permit retroactive consent or cancellation of an in-progress event |
| Journey workflow | Lifecycle transitions and unresolved-rider closure checks | Safety invariants remain enforced; configurable boarding lead time does not bypass rider reconciliation |
| Attention navigation | Outstanding-item eligibility, priority, expiry and resolution propagation | Requests and school-event services; domain-specific, not one global notification switch |
| Messaging | Attachment type validation, reporting/relationship safeguards | Approved formats and safety constraints remain enforced; size/edit limits are configurable above |
| AI operations | Daily/monthly budgets, rate/step limits, context compaction and memory caps | Deployment-managed configuration below; school admins cannot raise shared billing caps |
| Sessions / uploads / workers | Session expiry, request/upload bounds, worker intervals | Backend config and domain validation; deployment-managed |
| Data retention | Transport location retention above; historical chat retention values remain stored but are not editable or enforced | Automatic message deletion is not enabled; do not claim it is active or expose destructive cleanup as a casual setting |

This is an inventory of the reviewed configuration surfaces, not a claim that every
numeric constant has been migrated. Each remaining candidate needs a defined scope,
allowed range, safe default, permission, audit, concurrency behaviour and regression
tests before becoming admin editable. Security invariants remain enforced in APIs.

## Configuration contract (migration 083)

New institution controls use typed columns with database bounds, strict API input,
active-admin/current-institution checks, optimistic revision checks and transactional
before/after audit. Defaults preserve existing behaviour. Updates apply immediately to
open workflows; they do not rewrite past attendance or handover records. Event saves
include the operating-rule snapshot in their audit. Rule changes do not proactively
push a cross-device refresh yet; fresh API reads enforce the current rule.

Deployment owners can configure (restart/redeploy required):

- AI calls/run: `AGENT_MAX_MODEL_CALLS` (1–20, default 10).
- AI tools/run: `AGENT_MAX_TOOL_CALLS` (1–40, default 12).
- AI tools/model response: `AGENT_MAX_TOOL_BATCH` (1–4, default 4); writes still serialize.
- Existing AI spend/rate controls: `AGENT_DAILY_BUDGET_MICROS`,
  `AGENT_MONTHLY_BUDGET_MICROS`, `AGENT_USER_HOURLY_LIMIT`, `AGENT_USER_DAILY_LIMIT`.
- Existing memory controls: `AGENT_MEMORY_TOKEN_BUDGET`, `AGENT_MEMORY_MAX_ITEMS`,
  `AGENT_MEMORY_ITEM_TOKEN_LIMIT`, `AGENT_MEMORY_TTL_DAYS`, `AGENT_CONTEXT_WINDOW_TOKENS`.
- Existing session/worker controls: `SESSION_TTL_SECONDS`, `EVENT_WORKER_INTERVAL_MS`,
  `EVENT_BATCH_SIZE`, `EVENT_CLEANUP_BATCH_SIZE`, `EVENT_REPLAY_LIMIT`, and SSE limits.

No deployment values or credit allowances were changed by this implementation. Model
output/reservation bounds, the requested 30% compaction trigger, security floors and
transport state invariants are intentionally not arbitrary school-admin switches.

## Deliberately separate

- Academic attendance minimums and eligibility: Academic setup / school policies.
- Leave allowances and entitlements: Staff leave settings.
- Published policies, acknowledgements and approvals: Governance.
- Terms, periods, routes, stops and dated assignments: Operational planning data.
- Payment destinations, verified accounts and collection instructions: Finance setup.
- Account permissions and memberships: Account access.

Immediate operating-rule updates do not implement the blueprint's proposed full
draft/rehearsal/approval/scheduled-policy lifecycle. Existing records are not rewritten
when observation windows change. Cloud rollout and phone acceptance remain separate gates.

## Messaging enforcement — 27 October 2026

The existing category controls govern both new and already-open conversations.
Direct-message switches concern learner/guardian-to-staff pairs. Current campus
memberships and conversation authority apply, not the global role assigned when an
account first signed up. A campus administrator role does not override a learner
relationship's restriction. An explicitly appointed group moderator retains that
conversation's posting authority; ordinary group members follow its reply rules.

Communication hours use the institution timezone and selected Live/Simulation
clock. The start is inclusive and the end exclusive. Overnight ranges cross
midnight; equal start and end means all day. Outside the window, new direct
conversations, sends and edits are refused with a useful explanation. Reading,
mark-read and reporting remain available. Recipient discovery still
works outside hours, but direct-policy-ineligible pairs are not offered. Governed
group member selection has its own permission-checked purpose and does not grant
direct-message access.

Queued Matrix sends/edits recheck the same policy before provider effects. Closed
hours retain ordered pending work; disabled direct/reply/attachment rules block
it. Redactions remain possible rather than waiting for communication hours.
This is an outgoing optional bridge, not a claim of real provider delivery or E2EE.

Automatic class-thread membership is a mechanical projection over canonical
class, enrollment and dated access sources, not a read-time setup action or an
autonomous agent decision. The same current class authority guards REST,
attachments, notifications, realtime and provider access even if a stale
participant row remains. History is retained when someone leaves a class.
The source projection must not invent a human creator or require an extra user
confirmation for routine roster changes. Delivery evidence belongs in the
implementation plan/QA record; this contract alone is not proof of release.
