# ThatCampus AI — conversation and execution contract

ThatCampus Assistant reads authorized records and completes supported tasks in
conversation through authenticated domain APIs. The Campus Model Core and the
owning domain services retain authority over campus records.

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

The active capability contract is `2026-10-09.2`. Effective availability combines
the signed-in user's current authority, exact record scope and a compatible API
binding. The Assistant discovers relevant registered capabilities on demand.
Institution-wide discovery requires the same institution scope as the owner.
A collection search or topic match can suggest a tool. It cannot make an
unseen record, mismatched child or hidden authority executable.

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
Some exact sources use an effect-free owning calculation behind POST. The
operation's verified effect determines whether it can be used as a source.
A capability can validate and minimize the owning API receipt before success is
recorded. A response with an incorrect record, version or command correlation
leaves an admitted action uncertain and does not permit replay.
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

A reviewed binding can opt in to reconciliation through an authorized,
verified-effect-free owning receipt read. It must prove the originally claimed
command against its stored review and current source access. An ambiguous
dispatch or repeat of the exact decision may settle a proven outcome. An
absent or conflicting receipt leaves it uncertain and sends no command again.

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
through compatible current APIs. Withhold protected content, charts and actions
when the source cannot be reverified. Report actual authority loss as an access change. A missing compatible safe read,
unavailable record or temporary lookup failure has its own outcome and leaves the
saved history intact. A narrower paged result may conservatively hide earlier evidence.
Conversation memory does not bypass record permissions. Native protocol state
and opaque reasoning signatures stay within the bounded run.

Prompts separate stable policy, current authorization/time scope, intent, relevant
domain skill, response style, permission-filtered tool schemas and untrusted data.
Human-facing titles are separate from instructions. Internal prompts, probes and
provider errors stay server-side. Conversational turns use the configured model
through the same authorized orchestration, including greetings. For clients that
negotiate conversation input, the model sees the form purpose and field IDs with
the authorized tools already offered in the turn. Discovery supplies the same
metadata when a needed capability is outside that selection. The exact action
review still governs consequential changes. PostgreSQL owns run recovery and
approval state. Vertex readiness uses the same SDK authentication client as
inference and stops waiting after three seconds. Model history stays isolated to
each run. Each generation attempt reserves allowance before dispatch. Identical retries can retain the
provider token count within that generation. Changed inputs require a new count.
Debug timing reports request preparation, count, allowance and generation with
no prompt or student content.

Conversation reads use the same model and tool loop across features. When a
request needs campus data, the model selects an authorized read, the owning API
returns the data, and the model uses that evidence to answer or continue. An
accepted A2UI read form supplies validated parameters for the owning API, then
the Assistant can summarize the result. If that optional explanation fails, the
verified source remains available. Evidence admission rechecks current authority
and the active run after the read returns. Workflow skills guide tool selection
within the same model call.

The runner can fetch a batch of up to four independent, explicitly verified
reads concurrently. All tools must have been offered in that turn, and every
input must validate against the scope and record references available before the
batch. Dependent reads, mixed batches and unverified sources follow the ordinary
serial path. The runner correlates results and admits evidence in call order.
A failed read does not invalidate a successful sibling. Stop fences further
dispatch and evidence admission. An owning read already in flight can finish
without feeding a new model step. Review, write and human-input controls still
use their existing serial flow.

Active runs can negotiate a bounded lifecycle
projection independently of AG-UI. The polling response contains
only the exact owned run and phase. A transition triggers an authorized detail
refresh for the answer, sources and review. Older servers and projection errors
fall back to detail polling. Pending idle reviews still refresh their authority.
Rejected/expired/stale/failed/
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

### Domain skills

`backend/src/agent/agent-skills.ts` assembles application-owned workflow guidance with
stable skill IDs and independent revisions. Each step names the exact tools it
requires. The server includes a step only when those tools are offered in the
current model call, and adds each applicable skill once to a relevant tool
description, up to three skills per call. After `find_tools` changes the offered
set, the same projection prioritizes guidance relevant to the most recent
successful discovery when more than three skills qualify. The prompt version
tracks this change independently of the capability and transport contracts.

The current skills cover schedule and class registers, attendance observations,
principal analytics and assignments. The Assignment adapter defines guidance for
published work, a private draft save and exact submission review. The catalogue
and owning APIs continue to decide availability, evidence, effects and human approval.
When adding a skill, use the owning domain contract and registered tools for
each step. Keep shared conversation and approval guidance in the base prompt.

### Conversation and execution

Compact, fullscreen and split share one Assistant conversation and execution
path. The configured model explains, answers or requests a registered owning
API capability through the server. Giving task details starts preparation.
Consequential effects wait for an explicit in-conversation confirmation of the
exact action. Authorized reads and capability-approved monitored effects follow
their existing controls. A handoff can include an authorized source or destination
link that the user chooses to open. The app can also open a screen when the user
directly requests navigation.

Each request resolves the current Live account, campus and learner scope at the
server. The domain owner rechecks scope and source before any effect. Stop uses
the durable dispatch boundary, and only a verified owning outcome establishes
completion. The existing AG-UI HTTP events remain available for ordinary
conversation/status. Older app-control and mode endpoints are retired. Obsolete
requests fail closed. Stored conversation history and already recorded outcomes
remain available when current source access can be verified. Unresolved earlier
work is reconciled as stopped or uncertain according to its dispatch evidence.

### Screen context and navigation

Navigation protocol `1` is negotiated independently of A2UI. A supported
client can send a public view key for the workspace focused under the
conversation. The model receives a bounded screen label. IDs from the current
URL, form fields, workspace records and visual contents stay out of that hint.
Use the authorized owning APIs to answer questions about the view's data.

An exact direct request can resolve without a model. For natural requests or
follow-ups such as “Could we look at that while you explain?”, the conversation
runner can find authorized menu destinations and present them alongside a normal
answer. The model receives short public labels, descriptions and keys from its
current search. Private Today and Work record titles and route selectors stay
outside model discovery. The server only accepts the keys from that search.
An unambiguous move needs a clear instruction or acceptance in the latest user
message. Explanations can offer links, and ambiguous matches show choices.
A completed turn can publish a single navigation result. A prior suggestion,
pending form, action review or record effect grants no automatic follow-up move.
Lookup uses the passive workspace projection. Some exact detail
views require an owning record link. Message threads opened from the Assistant
leave read status alone and expose a manual mark-read control. Teaching Sessions
opened this way project their scheduled details without materializing attendance.
Virtual Campus opens its published view and leaves layout setup to the user.
Restricted Care details, attendance occurrences without a retained register,
and views launched with editor or action parameters stay with their owning
workspaces. Search includes authorized menu entries and published record links.
It does not search the full record inventory or identify the contents of a modal.

The server ties the result to the originating run, thread and client request.
Thread detail projects it only for the latest completed request in the same
session and scope, after rechecking the authorized workspace. The focused
client can use a fresh result once through the existing guarded navigation
stack. Stop, backgrounding, focus or session changes, and recovery retire the
client's automatic opening authority. The client retains drafts and offers an
explicit link when there is still a current eligible destination. Results say
whether the app found a destination. A server response alone cannot confirm an
open. No permission changes or screen controls are part of this protocol.
The Assistant retains its Live-only eligibility.

### Compact and expanded presentation

With Pro enabled, the Assistant control in shared navigation toggles the compact
conversation over the retained workspace. Activating the latest reply opens the
full conversation. Pressing it and holding copies the full plain-text reply.
Keyboard and accessibility actions keep the same acknowledged copy behavior.
While a request is working, its progress and Stop remain in the composer.

On iPhone, the expanded conversation hides workspace navigation and header.
iPad opens the conversation beside the app when the window fits both and stacks
the panes in narrower multitasking windows. The compact reply and input retain
their shared theme and use Liquid Glass where supported. Collapsing or expanding
preserves the conversation, unsent question and pending review. The full
conversation contains approval and report details.

### A2UI forms, approvals and results

Validated A2UI 1.0 surfaces support structured input, source links, charts and
exact decisions. The application owns the component catalogue, field schema and
authorized actions. A control can only submit the current form or the exact
server-owned decision. Changing a detail requires a fresh review.

Conversation input protocol `2` is independently negotiated. Registered definitions
cover Calendar publication, Facilities repair intake and a published Calendar
date filter. The renderer builds the form from its validated descriptor and
submits the exact values on Continue. The server binds the form to its original
thread, run, account, session, campus, learner and expiry and checks the current
source again on resume. Write details can prepare a separate approval. Stop,
dismissal and an accepted replacement question retire waiting input. Same-key
retries reconcile the single durable continuation. Older forms require a new
request. Ordinary conversation remains available for simple questions and details.
[A2UI data binding](https://a2ui.org/concepts/data-binding/)

Live Assistant execution remains separate from selected Simulation. Ordinary
workspace controls retain their domain-owned selected-world behavior.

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

OpenAI Responses, Anthropic Messages and OpenAI-compatible Chat Completions use
AI SDK Core v7 through the existing `AGENT_PROVIDER` setting. Requests go directly
to the configured provider endpoint. Each call generates one model step and
returns tool proposals for ThatCampus to validate and dispatch. ThatCampus
continues to own the capability catalogue, approvals, run limits and outcome
reconciliation. OpenAI Responses omits the unsupported `propertyNames` keyword
from its tool schema. ThatCampus still validates those keys against the canonical
schema. Gemini and Vertex keep the official Google GenAI adapter, and
Ollama keeps its native adapter. The evaluated AI SDK Vertex adapter dropped
function call and result IDs in a protocol fixture. Tool-result correlation
remains required for any future adapter migration.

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
Assistant rollback setting. The Assistant requests Low when configured to use
Flash-Lite. The models share the configured daily and monthly ledger. The
Assistant reserves against its configured output ceiling before each billable
attempt.

The local Gemini 4 Hydrogen candidate uses the same Vertex project and durable
allowance, with Low initially and one admitted High step when needed. The
adapter requires the provider's function-call IDs and signed first call part
before releasing calls to the app. Hydrogen stays inactive until the configured
project can complete a live synthetic tool loop. The hosted service uses
Gemini 3.8 Flash. [Gemini 4 migration guide](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/start/get-started-with-gemini-4)

Cloud/provider status must distinguish configuration/auth readiness from an actual
successful inference. Before use, approve data handling and evaluate the exact
model against synthetic authorized workflows; authorized records can still be
sent to the configured provider. Protocol support is not reliability certification.
A missing cloud provider must not be described as an unavailable local model.

Gemini/Vertex uses official `@google/genai` with native response parts and thought
signatures, matching function response names/IDs and grouped consecutive tool results.
SDK automatic tool execution is disabled; application validation owns every effect.
Bounded jittered generation retries use `p-retry`, at most three attempts per
model step, with at most one retry after a provider timeout. Exact Vertex token
counting has a four-second deadline. Vertex generation has a 12-second attempt
and 28-second step deadline on Flash-Lite, and 16/36 seconds on Flash Medium.
Flash High permits one attempt with 24/30-second deadlines. These are local
wait limits. A cancelled or late provider response cannot drive app work, and
every dispatched billable attempt keeps its durable reservation. SDK retries
are disabled. Never automatically retry writes, blocked content,
permission/identity failure or permanent request errors.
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

The server uses the existing PostgreSQL run, approval and recovery records
for API Chat. Its provider adapter handles model inference. The app owns tool
selection, authority, evidence, spending and exact confirmation. Public search
continues through its bounded source adapter. External peers require their own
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
Approval transfer from a delegated Telegram request to a native app session
requires a separate verified handoff. In-app Chat approvals use their originating
authenticated session.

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
