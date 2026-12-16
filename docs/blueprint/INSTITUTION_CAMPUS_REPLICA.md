# Institution and campus replica model

Status: accepted campus-topology domain model, 16 October 2026
Blueprint basis: [ThatCampus product blueprint v2](PRODUCT_BLUEPRINT_V2.md) and
[Campus digital twin and agency architecture](CAMPUS_DIGITAL_TWIN_AND_AGENCY_ARCHITECTURE.md).
User decision: institute setup should feel like constructing a digital replica of the physical campus, from one teacher and one learner to a multi-branch institution.

This document owns the campus-topology domain projection. It does not define the
Campus Model Core and its tables are not a shortcut around the model-core API. The
topology domain keeps authoritative campus, space, resource and placement rules;
stable cross-domain identity and relationships are registered through model-core
ports in the same application transaction.

## Product boundary

Institute setup answers four questions without mixing them:

1. **What institution is this?** The existing `schools` record remains the tenant and legal/operating institution anchor.
2. **Where does it operate?** Campuses/branches and their physical or virtual spaces form a navigable hierarchy.
3. **What belongs where?** Academic groups, staff and bounded operational resources receive dated placements.
4. **Who may configure or operate it?** Institution administrators configure the tenant. Principal and other operational authority comes only from explicit role/work assignments, not from administrator membership.

The model deliberately does not become a property-management, depreciation, procurement, maintenance-ticket or general inventory product. It records only the resources and locations needed for campus operations, scheduling, safety and capacity decisions.

## Core model

### Institution

`schools` remains the tenancy anchor. One-person tutoring and a multi-branch school use the same model; the smaller institution simply has one primary campus, few spaces and optional resource holdings.

### Campus

`institution_campuses` represents a physical branch, learning centre or virtual campus. A nullable `parent_campus_id` supports a regional or parent/child branch structure without requiring it for ordinary schools. Important fields remain relational: type, lifecycle status, primary-campus flag, address and timezone.

Rules:

- every institution has exactly one primary campus;
- a primary campus cannot be inactivated until another primary campus is selected;
- parent campuses belong to the same institution and cycles are rejected;
- inactivation is rejected while the campus owns current class/staff placements or active resource holdings;
- creation of an institution backfills one primary campus automatically.

### Space hierarchy

`campus_spaces` is an adjacency-list tree scoped to one campus. Supported types cover the bounded operational needs: building, wing, floor, classroom, laboratory, library, office, auditorium, sports area, workshop, staff room, gate, outdoor area and other.

Relational attributes include capacity, accessibility, bookability and lifecycle status. `attributes` is reserved for non-authoritative extension metadata; authorization, capacity and identity never depend on an opaque JSON field.

Campus Setup's hierarchy shows place codes and recorded room details on each
row. Search results identify the full parent path and offer child creation for
active containers. Repeated entry keeps the selected parent and clears the
previous room's details. Returning from an editor keeps expanded branches
open within the current Campus Setup visit.

Campus Setup can record a separate exam seating limit and optional AV notes.
The exam limit can be lower than the general capacity, including when desks
are spaced differently for a sitting. With no exam limit, Assessments uses
the general capacity. PostgreSQL checks both values on the same room record
so an older editor cannot accidentally lower the general capacity below a saved
exam limit. Omitted fields keep their current values. AV notes are descriptive
and visible to exam planners and invigilators through their current access.
[PostgreSQL check constraints](https://www.postgresql.org/docs/17/ddl-constraints.html#DDL-CONSTRAINTS-CHECK-CONSTRAINTS).

Rules:

- a parent must be in the same institution and campus;
- a space cannot parent itself or one of its descendants;
- spaces with live child spaces, placements, timetable bookings or resource holdings cannot be silently removed;
- space codes are unique within a campus;
- historical room text is migrated into classroom spaces and preserved as a display snapshot.

### Resource types and holdings

`campus_resource_types` describes reusable institution-defined kinds such as Computer, Projector and Chemistry lab equipment. `tracking_mode` is either:

- `pooled`: a quantity at a location, such as 30 computers in Lab 2;
- `individual`: one identified unit, such as a school bus or tagged projector.

`campus_resource_holdings` places that type at a campus and optionally a space. Individual holdings may carry an asset tag and always have quantity one; pooled holdings carry quantity. State is deliberately bounded to available, unavailable or retired. Maintenance workflows and financial asset accounting remain outside this module.

Campus Setup can record manufacturer, model, next inspection, expiry, warranty
end and maintenance-contract end on the holding. Individually tracked items
can also record a serial number alongside the campus asset tag. A pooled date
describes the entire holding. If copies need separate inspection or expiry
dates, give each its own holding. These calendar dates are descriptive. Staff
still use the existing Repairs and Resources workflows for changes in
condition or custody.

Only authorized catalogue editors can save these fields. Saves retain the
existing revision and retained-action checks. A field omitted by an older
client keeps its current value. Clearing a field sends an explicit null.
Enter equipment details in the editor after a bulk import. There is no
scheduled inspection reminder or automatic expiry action.

Campus Setup accepts up to 100 places or equipment rows per reviewed CSV import
into one selected campus. The downloadable templates contain only the accepted
column headers. Places can reference an existing active parent or another row
in the batch. Review shows the full parent path and code, including proposed
ancestors. Locations for equipment must already exist on the selected campus
when a place code is supplied. Review edits are local until the existing
transactional import is submitted.
Equipment review identifies asset tags already in the institution and later
occurrences of a repeated tag in the file. The reviewer can replace a tag,
skip or restore a row, or skip the currently flagged rows as a group. The
final count reflects the rows selected for import. Refresh equipment to check
against current holdings if another import took place. The server still
validates institution-wide uniqueness and saves the selected batch atomically.
Existing equipment is never overwritten by CSV import.

Campus Setup shows separate counts for Places, Equipment and Resource types.
Equipment counts holding records at the selected campus, including pooled rows.
Resource types belong to the institution and remain discoverable across campuses
even when there are no holdings. Both Campus Setup and the Resources catalogue
offer a searchable list of types. Opening a type shows its tracking method,
unit and authorized equipment in the current scope. Adding equipment from a
type preselects it without creating a holding until the user saves.
The icon defaults to the resource category or a recognizable type name.
Authorized catalogue editors can save one of the app's icon codes on a type
or reset it to Automatic. All equipment of that type inherits the selection.
Lending and linked repairs use the same icon. The update uses the existing
resource type revision and review. An omitted icon field preserves the
current choice, an explicit null resets it, and CSV columns stay unchanged.


Resource types and the Add resource type form accept a UTF-8 CSV file or pasted
text with up to 100 types and a 64 KiB limit. Use
`name,code,category,tracking_mode,unit_label,is_active`.
Name and code need values. Blank optional cells use the manual form defaults.
Review shows the normalized values before submission. A duplicate code anywhere
in the file or catalogue rejects the entire import. The batch uses the existing
catalogue authorization and type writer, records the ordinary per-type events,
and returns the original receipt on exact retry. It creates no equipment holdings.
After import, **View resource types** filters the refreshed, authorized
catalogue by receipt IDs.
A repeated file can open matching existing types by code without a write.
Neither imported codes nor the receipt grant access to a catalogue entry.

#Class locations and Staff placements link to the existing creation forms for
an active campus, even when the list has no records. The form suggests that
campus, and Back or a confirmed save returns to the originating placement view.
Staff onboarding can create a person or attach a person who already exists.
**People & groups → Add people** opens staff onboarding, bulk import or
single-person creation. The staff option follows the staff workspace access
check. The importer has a blank CSV template for full name and optional
connection, email and phone. Bulk person creation does not establish
employment or enrollment.

## Effective-dated placements

`class_campus_placements` assigns an academic class/cohort to a campus and optional home space for an effective period. `staff_campus_assignments` does the same for staff and supports more than one concurrent campus while allowing only one current primary campus.

Placements preserve history. A move closes the prior row and creates a new row in one transaction. They do not change academic identity, enrollment history, staff role, permissions or responsibility assignments.

Rules:

- the selected home space is an active teaching place on a physical campus;
- current and future home-room placements must be moved or cleared before the
  room can be inactivated, changed to a non-teaching type or its campus made
  virtual. Room names and parents within the same campus can still change.
  A room referenced by class placement history keeps its original campus ID;
- Campus Setup shows the canonical room path and code. A previously saved
  ineligible room stays visible for correction and is excluded from the
  available home-room count;
- overlapping primary placements for the same class or staff member are rejected;
- a placement cannot begin after it ends;
- class placement normally follows academic-year boundaries, but an administrator may use another reviewed effective date;
- students inherit their ordinary campus context from current enrollment and class placement; explicit student location records are not duplicated.

### Scheduling integration

Published timetable slots, versioned schedule periods and dated day-plan periods may reference `space_id`. Their existing `room` text remains a display/audit snapshot for old records and external exports. New editors choose an actual space, and the service writes its current name/code snapshot.

Conflict checks can therefore evolve from comparing free text to comparing stable space identity. This slice adds the durable relationship; full capacity and collision acceptance remains timetable scope.

## Administrator and Principal separation

An institution creator receives an active `admin` membership. That membership controls configuration, account access, institution setup, operating rules and activation. It does not itself mean the person is Principal.

Principal is an operational position/role assigned through the existing role/work architecture with explicit scope and dates. During compatibility migration, existing administrator routes may retain their `/principal` technical path, but visible identity, home routing and future authorization must treat administrator and Principal as different concepts. Removing the legacy implicit operational bypass is a staged access migration because multiple established services currently use administrator membership as their authorization boundary; it must not be represented as complete until those services use explicit assignments.

## Setup experience

The administrator sees one connected campus, not a catalogue of unrelated forms:

1. Institution and campuses.
2. Buildings and spaces inside the selected campus.
3. Classes and staff placed into that campus.
4. Bounded equipment/resources placed into spaces.
5. Academic structure, people/roles, account access and operating rules linked as connected configuration domains.

The overview uses computed readiness rather than self-declared completion. Required checks are capability-pack aware. A small coaching institution may be ready with one campus and no tracked equipment; a multi-campus school must resolve unplaced active classes and staff. Optional resources never block activation merely because the catalogue is empty.

## Transaction, audit and concurrency rules

- every command verifies active institution-administrator membership inside the transaction;
- every mutable aggregate uses a revision and rejects stale writes;
- cross-tenant campus, parent, space, resource, class and staff relationships are prevented by composite foreign keys and service checks;
- effective-dated moves lock the current placement before closing it;
- mutations write an append-only setup audit and scoped event-outbox fact in the same transaction;
- public-demo sessions remain read-only under the existing guard;
- browser/database roles receive no direct table grants.

Device and connection approval, pause, resume and revocation use the existing
administrator scope and registration service. Clients that see
`supports_source_receipts` retain a command ID with the exact request. The
source change, audit, event and receipt commit together. The existing
transaction lock serializes retry and discard. A historical receipt can confirm
an earlier phase even after the source changes. Campus Setup separately reads
the current source status before reenabling its controls. Older clients and
servers retain the compatible keyless path, with uncertain results inspected
without an automatic resend. [PostgreSQL advisory locks](https://www.postgresql.org/docs/17/explicit-locking.html#ADVISORY-LOCKS).

## Migration and compatibility

1. Create a primary campus for every existing institution.
2. Convert distinct non-empty class `room_number` values into classroom spaces.
3. Create current class placements using the relevant classroom when one exists.
4. Create current primary staff-campus assignments using the staff joined date.
5. Add nullable space references to timetable records; preserve all room snapshots.
6. Seed common resource types without creating fake holdings or quantities.

No existing class, staff, timetable, attendance, enrollment or room history is deleted. No equipment is inferred from text or demo assumptions.

## Deferred acceptance

- explicit Principal assignment and removal of every legacy administrator operational bypass;
- timetable capacity/collision validation using `space_id`;
- campus-scoped emergency/gate behavior and device binding;
- bulk campus/space import;
- physical mobile validation with a real multi-building and multi-branch administrator;
- any facilities-maintenance or financial asset-accounting capability.
