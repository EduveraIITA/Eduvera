# Production role cutover approval and checks

21 December 2026. The owner approved independent Cloud Run, Pub/Sub and Cloud Scheduler configuration. Browser inspection of the project billing report showed ₹8,307.92 in savings and ₹0.00 net spend for 1–21 December, with ₹0.00 forecast for the month. The account has limited project-level billing access and omits the remaining credit balance. The approved existing database remains regional HA, db-custom-1-3840.

The read-only live database capacity observation showed 100 maximum connections, 3 reserved, 19 observed including 14 in other databases, and a DT runtime role cap of 12. The split envelope requires 11 steady and 22 overlapping. A temporary Cloud SQL administrator changed only the DT runtime role connection cap from 12 to 24 and was deleted immediately. The read-only database tier, main application pools and existing ERP role isolation are preserved. See the JSON receipts.

The initial immutable Cloud Build failed at the strict Simulation conformance lock, which the release branch had stale after evidence test and frontend environment changes. The audit found those exact two component changes and no conformance errors. Revision 830 regenerates and verifies the lock after review; local backend build completed. No production traffic changed as a result of the failed build.
