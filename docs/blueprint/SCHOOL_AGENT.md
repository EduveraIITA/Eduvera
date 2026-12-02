# ThatCampus AI — conversation and execution contract

ThatCampus Assistant reads authorized records and completes supported tasks in
conversation or through registered controls in the visible workspace. The Campus
Model Core and the owning domain services retain authority over campus records.

This is the maintained behavior/configuration contract. Current source, focused
tests and the delivery record establish implementation; historical release totals,
expired tunnel URLs and installed-model observations are not current readiness.

## Domain authority and effects

The versioned capability catalogue and `capability-contract.ts` own supported tools,
effect class, execution control, presentation, required reads and app destinations.
No model may execute arbitrary SQL, URLs, shell, JavaScript or credentials. Every
tool uses the existing authenticated domain API and its membership, relationship,
scope, time, revision and workflow rules. Tenant/person/child scope is injected
from the validated session/thread, never chosen by the model.

The active capability contract is `2026-10-09.2`. The local inventory records
155 entries spanning 66 autonomous reads, 2 monitored actions, 77 reviewed
actions and 10 human handoffs. Effective availability combines mode, current authority, record
scope, a compatible binding and, for UI actions, an eligible mounted owner.

| Effect | Control |
| --- | --- |
| Authorized read | May run autonomously through the owning API. |
| Explicitly classified reversible low-impact effect | Fresh grounded read and validation; execute once with monitored receipt. |
| Consequential effect | Expiring immutable review and explicit Confirm; repeat source/access checks before dispatch. |
| Physical handover, safety, safeguarding, institutional authority or account-security decision | Human owning workflow; no inferred evidence or automatic decision. |

The initial monitored effects are homework complete/reopen, not an automatic
classification of all writes. Attendance, marks, messages, fees and transport
planning retain reviewed controls. One assistant run causes at most one domain
effect. A pending review must be confirmed/dismissed before continuation.
Unsupported voice/upload/printing/import, authority or physical workflows are
honest app handoffs, not simulated successes. A request to chat never authorizes
invented recipients, dates, amounts, marks, physical observations or audit reasons.

Every effect binds a preceding authorized source and its hash/revision. Confirmed
commands are claimed atomically; duplicate confirmations never dispatch twice.
A domain write acquires its durable dispatch claim only after current validation.
Stop and the dispatch claim serialize on the same run. Before the claim, Stop
ends the run and prevents the write, even when another worker is still validating.
After the claim the exact application command can finish and record its receipt.
The Stop response distinguishes a prevented send, a committed dispatch and a
settled action. A committed dispatch does not establish that the write succeeded.
Turning off Pro applies the same boundary.
A crash or ambiguous network result at the write boundary becomes uncertain and
requires exact receipt/domain verification, not blind replay. Domain idempotency
is used where supported, never claimed universally. Only app-generated receipts
prove effects; model completion wording is not evidence.

Keep original owner/person/world and command commitments through recovery. A
failed refresh after acceptance must not offer a fresh write. Permission loss,
Pro disable, expiry and source changes fail closed. Physical attendance,
captured funds, account access and institutional consent are never inferred from
a command proposal or its software completion.

## Conversation, privacy and memory

PostgreSQL owns durable threads/runs scoped to owner, campus, persisted actor
context and selected child. Legacy portal keys are storage/scope details, not a
reason to create new persona portals in the shared application shell. History
returns the latest 20 threads and 50 turns per selected thread; older retained
history is not a claim that older-history pagination or deletion UI is complete.

Before displaying an old answer or placing it in model context, refresh its sources
through current APIs. Revoked or narrowed access hides old answer/chart evidence;
a narrower paged result may conservatively hide it. Conversation memory must not
become a way around record permissions. Native protocol state and opaque reasoning
signatures stay within the bounded run, not the user-visible transcript.

Prompts separate stable policy, current authorization/time scope, intent, relevant
domain skill, response style, permission-filtered tool schemas and untrusted data.
Human-facing titles are separate from instructions; internal prompts, probes and
provider errors are not ordinary user conversation. Rejected/expired/stale/failed/
uncertain proposals become truthful app-owned outcomes, never reusable arguments
or authorization. Preserve natural user turns and their newest explicit corrections;
do not require magic retry phrases or infer intent from a historical assistant
refusal. Topic routing preloads tools but cannot force a write.

At a conservative estimate above 30% of configured context, the same configured
provider summarizes the oldest chunk into goals, preferences, corrections, open
questions and receipt-level outcomes. Exclude school-record facts, identifiers and
tool arguments; label the summary non-evidence. Keep recent turns verbatim.
Compaction failure preserves unsummarized turns rather than inventing authority.
The app still refreshes every source before a record answer or effect.

### Execution policy

| Behavior | Where it is available | What the Assistant can do |
| --- | --- | --- |
| Chat | Compact, fullscreen and split | Ground and execute supported tasks through their owning APIs. Collect details and exact reviews in the conversation. |
| Interactive | Compact, after explicit activation | Operate one visible registered control at a time. Obtain supporting reads and use the owning screen's handlers. |
| Read-only | Compact, fullscreen and split | Read, analyze and propose in conversation. Uses operations explicitly checked for actual read effects. |

The server owns policy version 1 independently of the capability contract and
AG-UI. `GET/PATCH /api/v1/agent/threads/:id/execution-policy` resolves the current
mode and admits idempotent, expected-revision transitions even during a
pending review. Each request binds to its original policy and Live authority.
Interactive has an expiring grant for the originating authenticated client,
view session and generation. Recovery shows past work. A new Interactive
effect needs a current explicit grant. Legacy API-only Chat can run where
the account's effective mode permits it.

Expanding, backgrounding or taking over fences UI actions locally before
server acknowledgement. The server revokes future admissions and reports
already-claimed operations through their ordinary receipts. Collapsing Chat
keeps Chat. Read-only stays selected across presentation and scope changes,
with access rechecked before further work. Manual controls use normal user
authority. Read-only also blocks saving business drafts, marking items read,
persistent memory and job changes, action preparation, and exact approval
execution. Conversation storage, usage, auditing, and reconciliation of past
Assistant work remain available. Projection-only schedule and Attendance reads
avoid lazy initialization. The visible Assistant Attendance route uses the
stored queue. **Open full registers** is an ordinary user action that can load
upcoming duties. Assessment detail omits dynamic invitation delivery enrichment,
and Staff projection skips deadline reconciliation and delivery readiness.
Manual entry follows the owning screen's ordinary request.

The runtime prompt uses the shared Assistant instructions plus one effective
mode block. Model text, conversation details, memory, and client evidence have
zero authority to change mode or confirm an effect.

The mode button inside the composer opens the choices for the current
presentation. Its label and color identify the acknowledged mode. A pending
selection stays visible while the server confirms it. On iPhone, deliberate
horizontal swipes in the composer step through the available modes. The
gesture area between the buttons stays available while editing a populated
draft. A swipe up expands from compact and a swipe down collapses from full
view. Gestures go through the same policy change and presentation handlers as
the visible buttons.

### Compact and expanded presentation

With Pro enabled, the Assistant control in shared navigation toggles the compact
conversation over the retained workspace. The latest reply opens the full
conversation when activated and copies the full plain-text reply on a long
press. A screen-reader copy action and full conversation copy control use the
same acknowledged clipboard path. When there is no reply, the idle composer
offers a small conversation control beside Send. It hides as soon as text is
entered. While a request or local app action is working, the composer centers
current progress and its animated Assistant mark beside Stop. An idle reply
shows its Assistant mark outside the top-left corner. During a mounted UI
action, the pointer marks the relevant control. Stop interrupts local actions
and asks the server to cancel a running request using its exact confirmed
identity.

On iPhone, the expanded conversation hides workspace navigation and header.
iPad opens the conversation beside the app when the window can fit both and
stacks the panes in narrower multitasking windows. In compact view a shared
backdrop grows with the current reply and composer. It shares the reply corner
radius and leaves the rest of the workspace accessible. The composer uses
Liquid Glass on supported Apple systems and respects the system transparency setting.
Collapse restores the compact view and retains the conversation, unsent question
and pending-request recovery. Native phone Back collapses the full conversation.
App Back and Assistant source links follow the guarded navigation chronology.
The full conversation contains approval and report details.

Assistant replies, report charts, source links and approval controls in the
conversation use a bounded A2UI 1.0 catalog. The renderer binds report source and
decision events to the exact current server-owned evidence or action. Chart
data, available routes and authority still come from the existing owners.
Virtual Campus facility review and room description open as a task inside the same
Assistant surface when enabled. Map pins are placed on the exact retained map
and the app can resume the task without choosing a new campus or floor.
The Assistant can use the current authorized Virtual Campus directory to open
setup. Further settings and actions need their own contract, scope and review.

### App copilot protocol

The authenticated Live Assistant continues to use AG-UI 1.0 HTTP event batches,
A2UI for conversation content, and the existing Expo CopilotProvider for visible
controls. Mode, UI context and step receipts negotiate independently. A
client can opt into typed step receipts by echoing `stepReceipts=2` from
the authenticated UI capability offer. The `workspace_ui_v2` event carries
one exact command, action schema identity, input hash, sequence and original
grant. The app validates the live source before asking the server to admit it.
AG-UI still correlates the call and its arguments by the same call identity.
Earlier v2-context clients retain their one-shot admission and prior command
and result formats. V1 clients retain their established wire format.
[AG-UI tool calls](https://github.com/ag-ui-protocol/ag-ui/blob/main/docs/spec/1.0/events/tool-calls.mdx)

Workspace review has a separate opt-in. The status response advertises
`ui_review_request_protocols: ['1', '2']`. The authenticated capability
handshake requests the highest supported `review_requests` version alongside
`step_receipts=2`. The admitted context echoes the chosen version. Version 1
supports campus creation review. Version 2 retains it and adds Diary
acknowledgement. Conversation detail uses the matching
`X-ThatCampus-UI-Review-Requests` header. Older clients receive only supported
review projections. Review metadata does not grant execution authority.

Feature-authored definitions add searchable descriptions, routes, permissions,
required context, observations and action schemas to the existing workspace
manifest. The runtime resolves discoverability, reachability and current
execution independently. Mounted bindings register focus, action-specific
readiness, owner scope and revisions. Only allowlisted projections leave the
owning screen. Private editable values stay local. The app verifies a result
from a fresh observable state and rechecks sources through owning reads before
continuation. Client evidence can establish visible state. Persisted changes
require domain receipts.

The shared adapters cover assigned, teaching, self and dependent timetable
dates, assigned timetable activity browsing, Attendance dates and queue,
Facilities filtering and repair preparation, Notifications browsing, and
campus draft preparation and exact human review. Calendar adds date, month, view and page navigation
for each contributed campus or learner variant. Required sources gate that
action. When a separate source fails, the observation describes the loaded
subset and preserves the visible warning. An unavailable required source
produces a partial result for the selected date and ends continuation.
Diary reads and browses the exact authorized learner, with visible paging and
item details. The self and dependent variants expose Report completed and
Undo reported completion under the existing monitored capability policy.
Private notes still lack an Interactive binding. An exact published update
can present its existing consequential acknowledgement review.
Manifest-only routes provide authorized destinations. Their other controls
still need integration.

The legacy campus controls retain their exact input checks, visible targets,
and LangGraph PostgreSQL checkpoints for campus preparation and interior
selection. They operate only while a grant is current. When a campus name is
missing, the Assistant asks for it before operating the visible editor. Chat
continues to prepare an exact review through the existing workspace creation
API. The public-floor-plan and interior selection shortcuts retain their owning
manual gates. The nine compatibility controls are tracked in the coverage inventory.

A declared navigation ticket retires the source lease and correlates the
expected route and owner with the operation. The focused destination reports
its own readiness under a new lease. Manual navigation, edited fields,
ambiguous owners and changed authority block stale actions.

`POST .../workspace-ui-receipt` carries the source identity, a fresh projection
when available, and the execution and verification outcomes. The journal binds
the result to the original admission and deduplicates identical retries.
Only a verified current result starts a continuation. A stopped or expired
step can retain bounded historical evidence without acquiring a new lease.
Recovery distinguishes an expired unadmitted control from admitted work with
an unconfirmed outcome.
Both cancellation endpoints stop a managed flow through its original bound
workspace journal. Stored receipts remain bound to the originating authenticated
session and server origin even after Interactive is revoked.

Interactive homework requires negotiated v2 step receipts. The same visible
Diary handler submits the Assistant's scoped command to the owning endpoint.
The owner consumes admission and rechecks current policy, authority and the
exact learner, item and completion revision in the write transaction. A manual
change followed by a reversal changes the revision and invalidates the original
step. One root run can attempt one domain effect. Verified completion or
reopening requires both the owning Model Core receipt and a fresh Diary
observation. After revocation or settlement, the journal can reconcile a
matching historical Core receipt without replaying the effect or continuing.
Stop reports whether it prevented an offered homework change or the owning
transaction committed first.

Interactive campus creation uses the visible Your campuses form. The app
verifies the exact prepared name against the same mounted field. A correlated
`awaiting_input` receipt stages the existing durable approval and pauses the
Assistant's run. The response returns `review_staged: true` and an empty
continuation. Account then presents its exact human confirmation. Editing the
name, leaving the focused form, revoking the mode, dismissing the review or
stopping the run invalidates the pending decision. The conversation can dismiss
a workspace review. The authenticated owning onboarding request alone can
confirm it from the form.

The owning request consumes the original approval under the policy and
workspace locks, rechecks capacity under the account's provisioning lock,
and commits campus creation and the authoritative receipt in the same
transaction. An identical confirmed retry returns the owning receipt. One
domain effect per root run still applies. Changing the active campus ends the
old operation. The app starts setup through its existing handoff and the
Assistant does not continue under the previous campus grant. Ordinary manual
creation and Chat review use their existing controls.

Assessment browsing reuses the existing staff and family owners. Interactive
opens a staff list or exact projection-only detail and can browse the current
self or dependent learner's published assessment releases. The family owner
verifies the learner and publication together. The registered observations
expose bounded counts, selected filters and safe status. Marks, feedback,
learner identities, staff notes and search field contents stay out of the
model observation. Full examination detail, term reports, canonical
person-linked results and product effects such as marking and publication
remain manual in the workspace.

Staff Work has two Assistant-safe destinations. My responsibilities
shows the current actor's work and authorized assignment counts. Staff leave
review shows the current reviewer's pending and past queue with bounded counts.
Both use the owning projection-only read. Ordinary Staff Work reads can reconcile
coverage deadlines, so the Assistant hands those destinations over for manual use.
Staff decisions, replies, personal leave, coverage and setup still lack
Interactive bindings. Ordinary authorized workspace controls keep their
existing routes and rules.

The client opts into these installed browsing definitions when loading the
workspace manifest and using managed v2. An earlier client receives compatible
assessment navigation and manual staff handoffs. The opt-in grants no authority
and does not change the capability-policy or AG-UI protocol version.

For a declared return, the app reuses an actual retained entry when its full
destination matches the ticket. A different or unavailable Back entry causes
a guarded replacement to the exact requested route. Normal human Back keeps
its current history behavior. Dirty state, takeover and mode revocation still
prevent dispatch.

Events and Reports use a shared versioned mounted-route selector contract.
Search returns scoped feature summaries through either discovery tool, and
Interactive can open those exact contributions. The app opens the canonical
entry. Additional selectors describe only current mounted filters, pages
and exact records. They do not become arbitrary model-supplied destinations.
The manifest and agent requests negotiate this capability separately through
`X-ThatCampus-UI-Declared-Routes: 1`. Older clients retain navigation. The
ordinary attention routes stay manual because opening them can mark an alert
read. After committed navigation, the runtime subscribes to the focus and
readiness changes for the normal owning-query window. It continues as soon as
the exact owner is ready and cancels on revocation.

Event coordination, assigned Events and exact learner Events support visible
status, date, paging and detail controls. Report releases and published
learner term reports support scoped browse and exact release detail. These
flows use existing read-only domain endpoints. Event operating and financial
actions, report writes and canonical person-only progress currently remain
manual. Interactive observations do not expose marks, private remarks or
unregistered record content.

For a Diary update, version 2 stages an exact learner, item and published
content revision. The existing acknowledgement endpoint rechecks the current
actor, source and mode under its owning locks. The original review is
consumed in the same transaction as the acknowledgement row, its event and
the durable review receipt. The user must confirm on the actual Diary item.
A retry can return the existing receipt. A manual-first acknowledgement,
stale content or revocation cannot complete the pending review. A previous
recorded acknowledgement remains historical evidence. Ordinary manual
acknowledgement stays available in both selected worlds.

The compact dock, fullscreen conversation and iPad split retain the same
conversation and workspace. The pointer follows the measured visible control.
Stop and takeover remain available while it works. The provider and its API
stay Live-only. Same-owner manual homework in selected Simulation continues
to use the isolated world and its own authority.

Report release reviews use review protocol 3 inside the existing v2 command
and receipt transport. The installed client declares support before the
server offers that review version. It verifies the local note through a
bounded comparison in the receipt, then displays the owning report form's
exact review. The administrator's decision binds the draft, revision and
note. Academic Reports checks authorization, completeness and independent
review again inside the owning transaction. A retry returns the retained
outcome. Publish and Cancel are separate Chat approvals. The former Chat
submit, approve and return actions retain history. Unclaimed earlier
proposals expire as stale.

The Dining and Resources browse owners opt in separately from the report
review. They declare bounded routes and use their current authorized
queries to verify the destination. Dining publishes only bounded menu and
hour information to Chat. Resources Chat reads the actor's own borrowing.
Resources operator and personal views use separate permissions, and exact
personal detail checks the actor's current borrower or custodian binding.
Read-only admits these checked API reads. Its policy continues to exclude
workspace controls. These changes leave selected-Simulation manual
workflows under their current owners.

Repair report review uses separately negotiated review version 4 in the same
v2 execution and receipt flow. Chat prepares a review through the owning
Facilities API. Interactive prepares the location and problem through the
visible form, verifies both values without exposing their contents in the UI
receipt, and waits for a human to send the exact text-only self-report. The
owning command rechecks the current reporter, intake recipient and revision
inside the transaction and retains one exact outcome. The ordinary manual
form retains its existing actions. Photos, linked spaces or items, assisted
reporters, urgent reports and later repair operations need separate adapters.
Read-only excludes both repair staging and submission. The Assistant review
path is Live-only. Ordinary repair commands still follow their selected world.

Assignments opt in through their own client declaration. Published list and
detail owners bind the exact class, teaching offering, self learner, dependent
or canonical academic person. The owning read returns bounded published headers
and authorized aggregate progress. Chat and Read-only can read the current
learner or child without opening Assignments. On-demand search resolves current
authorized teaching classes, offerings and academic-self contexts without
requiring the user to supply internal IDs.

Assignment work uses review version 5 within workspace protocol v2. Chat can
save the learner's private draft as a monitored effect or prepare the exact
review for already-saved work. Interactive uses the visible learner response,
Save draft and Review & submit attempt controls. The human confirms the saved
text and ordered attachment manifest through the owning review. Saving and
submitting take separate runs. The learner, assignment revision, draft revision
and manifest are checked again inside the owning transaction. The historical
receipt cannot authorize a retry that changes work a second time. Private draft
and attachment contents stay outside model observations. Read-only cannot
change a draft or queue a submission. The Assistant remains Live-only and the
ordinary owner retains its selected-world behavior. Staff authoring, grading,
attachment changes and reviewer handovers still need separate bindings.

The [coverage inventory](../../artifacts/assistant-workspace-ui/coverage-inventory.json)
records the active catalogue, registered controls, route branches and remaining
bindings. End-to-end verification is tracked in
[Verification](../VERIFICATION.md#assistant-workspace-ui).

### Public web browsing

When public browsing is enabled, an authorized Live user can ask
“Search the web for …” or “Read this public page …”. The Assistant calls
[Exa’s keyless public search and page reader](https://exa.ai/mcp) with the exact
user-provided search terms or public HTTPS address. Browsing is independent of
model availability and shares a daily limit of 20 requests with public
floor-plan discovery. Sources are returned in A2UI with links that open on
request. Source excerpts are transient data and are never executed, passed to a
model or applied to a campus. Signed addresses and account or record context
are excluded. Simulation makes no public browsing requests.

### Bounded long-term personalization

Only an explicit durable statement in the current user message can change a
communication preference, recurring app-workflow preference or self-described app
familiarity. Retain an exact current-message evidence quote. One-off requests,
model inferences, assistant/tool text, record facts, action instructions, permissions,
contacts, health/care data, credentials, identifiers and precise location are
ineligible. Preferences affect wording/suggestions, never identity or authority.

Private PostgreSQL memory is owner/campus/context/category/topic scoped, not a
provider memory service or semantic record cache. Default bounds are 1,200 estimated
tokens, 32 items, 96 tokens per item and 365-day expiry, with deterministic
priority/recency eviction, revisioned topic updates and expiry cleanup. Runtime
configuration may lower/change permitted limits through the validated owner.
The owner can inspect/delete one or all memories via authenticated APIs and Profile
even when Pro is off. Audits retain category/count/contract, not private memory text.

Minimal live display-name/account/context data may personalize a turn; email/phone
are excluded. Identity and memory enter as explicitly untrusted user-role data.
Current record facts and actions still require fresh APIs. A vector index needs
an approved unstructured corpus and demonstrated permission-filtered retrieval;
it is not the source of transactional attendance, marks, money or action state.

## Grounding, answers and charts

Resolve exact unique names/admission numbers through the app; ambiguity requires
a human choice. Never demand database UUIDs or let the model invent scope/revisions.
The campus timezone owns today. Distinguish attendance presence from academic marks.
User-authored reasons/notes remain grounded in the user transcript; generated
explanations cannot populate audit fields. English grounding is not arbitrary-
language or universal intent certification.

The single-student attendance command binds learner, class, date and register
revision from authorized lookup. Review shows previous/new status and actual
reason. Only that learner changes; omitted notes/classmates remain untouched.
A draft stays draft even if every learner is marked; a submitted correction stays
submitted. Whole-register submission is a separate action. Dated roster,
instructional-day, correction-reason, lock/reopen, revision, idempotency and audit/
event rules remain native. The receipt opens that dated learner-focused register,
with Clear search returning to the full roster. Locked records require native reopening.

Keep a short natural opening; do not announce role, campus or date unless useful.
Later turns do not repeatedly greet or narrate account context. Decision makers
need exceptions/impact/next action; other people need their scoped practical task.
Simple answers use one or two sentences; ordinary replies target fewer than 80
words unless detail is requested. Role/context influences presentation, never access.

The model chooses an allowlisted chart preset, not numbers/code/HTML. Server
aggregates preserve denominator, scope, period, units, gaps and uncapped totals
despite pagination. Use complete partitions for donuts and label partial data;
subject attendance can be a daily-record projection, not independent lesson evidence.
Compact chat shows one latest chart with at most four bars; full chat retains
source charts, definitions and accessible tables. App-owned links preserve exact
learner/class/period/context; source revocation hides answer and chart together.
Render bounded text/limited emphasis, never executable HTML or clickable
model-invented URLs. Fee projections label INR and convert integer paise in code.

Principal-only analytics/review tools reuse the authenticated scoped aggregate
APIs. Ambiguous learners/classes require selection; no DOB, guardian contacts,
private feedback or SQL enters those projections. Charts and advisory review make
no intervention decision or communication by themselves.

## Provider configuration and readiness

`backend/src/agent/providers.ts` is the provider contract. The active deployment
must explicitly configure its approved provider; a code default is not evidence
that an on-device model is installed. There is no silent remote/local fallback,
automatic model download or public tunnel to unauthenticated Ollama.

| Provider | `AGENT_PROVIDER` | Configuration |
| --- | --- | --- |
| Gemini through Vertex | `vertex` | Explicit `AGENT_GOOGLE_PROJECT`, `AGENT_GOOGLE_LOCATION=global`, `AGENT_MODEL=gemini-3.8-flash`; service identity/ADC, no custom base or API key. |
| Gemini API | `gemini` | Explicit model/key; default API base `https://generativelanguage.googleapis.com/v1beta`. |
| OpenAI Responses | `openai` | Explicit model/key; default `https://api.openai.com/v1`. |
| Anthropic Messages | `anthropic` | Explicit model/key; default `https://api.anthropic.com/v1`. |
| OpenAI-compatible | `openai-compatible` | Explicit model and compatible endpoint; remote credentials where required. |
| Optional local Ollama | `ollama` | Existing local service/model; code fallback is `qwen3:8b` at loopback port 11434, not the deployment recommendation. |

These settings are separate from older `AI_PROVIDER`/`OLLAMA_MODEL` copilot/photo
configuration. Non-loopback endpoints require HTTPS, no embedded URL credentials
or redirects. Keys, ADC and tokens remain server-only, outside source/chat/logs/UI.
Vertex permits only the currently reviewed project/model/region shape enforced by
`vertex-auth.ts`; it also needs an unexpired `AGENT_ENABLED_UNTIL` allowance.
Gemini 3.8 Flash starts each Assistant run at Medium. It can request one High
model call through the typed `request_deeper_reasoning` tool when the current
goal, open screen, available tools and evidence call for deeper planning. The
harness can also escalate once after a recoverable invalid decision, such as
incompatible interface actions, invalid tool arguments or a claimed change
without an app receipt. The High call uses the same provider conversation and
signed tool history. Missing user choices, denied access, cancellation and
service outages retain their own handling. Existing deterministic workflows can
still run directly, and the run, tool and spending limits continue to apply.

Campus image/map inference uses Gemini 3.1 Flash-Lite, which is also an explicit
Assistant rollback setting. The models share the configured daily and monthly
ledger. The Assistant reserves against its configured output ceiling before
each billable attempt.

Cloud/provider status must distinguish configuration/auth readiness from an actual
successful inference. Before use, approve data handling and evaluate the exact
model against synthetic authorized workflows; authorized records can still be
sent to the configured provider. Protocol support is not reliability certification.
A missing cloud provider must not be described as an unavailable local model.

Gemini/Vertex uses official `@google/genai` with native response parts and thought
signatures, matching function response names/IDs and grouped consecutive tool results.
SDK automatic tool execution is disabled; application validation owns every effect.
Bounded jittered generation retries use `p-retry`, at most three attempts per
generation within the same total model-call allowance. SDK retries are disabled so
each billable attempt has a durable reservation. Never automatically retry writes,
blocked content, permission/identity failure or permanent request errors.
Diagnostics retain safe failure categories, not provider bodies or credentials.

## Access, resource and deployment limits

Staff require `ai.use` plus each underlying permission. The per-user Pro preview
preference is not billing or entitlement: off hides/denies Assistant and protected
specialist AI endpoints, cancels active work and invalidates pending effects;
re-enabling cannot revive them. Future paid entitlement requires an independent
server gate. Do not silently widen a staff role to enable chat.

Current limits are validated in `limits.ts`, not historical test totals: default
ten model calls, twelve tool calls and a four-tool read batch, with configured
bounds. Runs remain time-bounded and concurrency/lease/rate controlled. A model
response is capped at 256 KB; context, arrays and text are bounded and partial results
labelled. Consequential review expires after ten minutes. Inspect current code and
deployment limits before changing a value; do not interpret a usage reservation
as a provider invoice or a project-wide billing cap.

Cloud reservations occur before each attempted billable call, survive restart/
concurrency and are not refunded merely because a response failed or was cancelled.
Shared configured allowance covers other participating model callers, including
campus-scene import. Hour/day/account limits, trial expiry and deployment billing
controls remain distinct. Missing/expired allowance fails closed without disabling
ordinary campus tools.

Exclude credentials, capture tokens, precise GPS and sensitive medical/biometric
keys from model projections. Persisted authorized snapshots and action history
still require an approved retention, backup/erasure and storage-access policy.
Private agent tables retain RLS and revoked direct browser/PUBLIC grants; a
non-owner production runtime/RLS validation remains a separate gate, not implied
by successful application permission tests.

Use LangGraph TypeScript with PostgreSQL for the campus creation and building
selection handoffs.
Its [checkpoints](https://docs.langchain.com/oss/javascript/langgraph/checkpointers)
and [interrupts](https://docs.langchain.com/oss/javascript/langgraph/interrupts)
fit the existing database and support continuation across calls to separate
server instances. LangGraph exposes a
[TypeScript AG-UI adapter](https://www.npmjs.com/package/@ag-ui/langgraph).
Google ADK has a
[native Node AG-UI adapter](https://docs.ag-ui.com/integrations/google-adk-js),
[TypeScript A2A and MCP tools](https://adk.dev/api-reference/typescript/), and a
[model adapter interface](https://adk.dev/api-reference/typescript/classes/BaseLlm.html).
The decision favors the established PostgreSQL checkpoint path and retaining our
existing provider implementations. The app continues to own tool negotiation,
authority checks, evidence, spending and confirmation. The existing MCP-backed
search stays behind its scoped adapter. External A2A peers require their own
identity and authority review.

## External messaging transport

Telegram is an optional adapter, not a second assistant. Provider normalization and
delivery reuse `AgentService`, thread state, tools, memory, budgets and action review.
External identity is a locator, never campus authority. A signed-in user consumes a
short-lived single-use link in private chat; binding snapshots owner/campus/context/
selected child, then every turn reconstructs current scope/Pro/permission. Revoked
membership or child access applies without relinking. Groups are ignored; the bot
cannot initiate before a user starts it.

Provider update IDs deduplicate a leased PostgreSQL inbound queue. Do not retain raw
payloads or raw link tokens; store token hashes. Delete transport text after terminal
handling; canonical authorized threads and metadata-only delivery hashes/counts/
provider IDs remain. Tokens and webhook secrets are server-only.

Reads and monitored low-impact effects use one-use 15-second in-process delegation
to existing internal HTTP contracts, not stored browser cookies or bypassed API
guards. Consequential effects await app review at the exact thread; provider reply
text is never confirmation. Web and channels share AI limits.

Telegram is disabled by default. Enable only with `TELEGRAM_BOT_ENABLED`,
`TELEGRAM_BOT_TOKEN`, random `TELEGRAM_WEBHOOK_SECRET`, trusted HTTPS `PUBLIC_URL`
and explicit registration or `TELEGRAM_AUTO_REGISTER_WEBHOOK=true`. Verify token/
bot identity with `getMe`; `TELEGRAM_BOT_USERNAME` is only an optional override.
Do not carry forward an old Stage enablement claim as current deployment evidence.
WhatsApp needs its own reviewed business identity, policies, webhook, conversation
window and template implementation behind the same interface.

## Verification and unresolved gates

Extend the authenticated domain API first. Then add strict catalogue schemas,
permission/context rules, app-owned request/revision binding, classification and
verification destination. Test the read that grounds it, current authority, stale
and changed evidence, rejected/uncertain outcomes, duplicate approval and the
receipt's actual screen. Never treat a schema or mocked tool call as end-to-end proof.

Use fresh current PostgreSQL17 migrations and an explicitly disposable loopback
test database accepted by `backend/test/test-database.ts`. Never target Live,
a user's preview or another application's database. Focused agent integration,
contract, provider, memory, budget and channel tests are the baseline. Opt-in real
model evaluations must use synthetic data and approved spending, with test threads
kept out of normal users' history. No temporary broad permissions may survive.
Local Ollama, Vertex and conversation evaluation harnesses exercise different
providers and need their own explicit prerequisites.

Verify compact/full conversation, retained context, progress/cancel/restart,
confirmation/receipts, source revocation, error recovery, charts and narrow-screen
keyboard/focus/motion behavior in ordinary Live and selected-world surfaces.
Simulation must use its reviewed run-local state/effects policy; never infer that a
Live provider check proves isolated side-effect parity.

Remaining release gates include domain-by-domain action acceptance, adversarial/
multilingual and interruption/recovery evaluation, actual configured-cloud
inference, load/latency/failure drills, user/physical-device acceptance, retention/
deletion and provider-data approval, production non-owner RLS/backup validation,
and each external channel's signed-in link/private-chat acceptance. Framework,
deployment or historical passing totals do not close these gates.

## Primary references

[OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling),
[Gemini function calling](https://ai.google.dev/gemini-api/docs/function-calling),
[Google GenAI SDK](https://googleapis.github.io/js-genai/release_docs/classes/client.GoogleGenAI.html),
[Vertex function calling](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/tools/function-calling),
[Anthropic tool handling](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls),
[Ollama tools](https://docs.ollama.com/capabilities/tool-calling) and
[Google ADC](https://docs.cloud.google.com/docs/authentication/provide-credentials-adc)
inform provider protocol and identity. They do not establish application authority
or certify ThatCampus's current model quality.
