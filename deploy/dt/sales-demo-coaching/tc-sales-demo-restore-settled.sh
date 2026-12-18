#!/bin/bash
set -euo pipefail
[[ "${PGDATABASE}" == thatcampus_sales_demo_ready && "${PGUSER}" == thatcampus_sales_demo_restore && "${PGHOST}" == /cloudsql/eduera-511111:asia-south1:eduera-db ]]
cd /seed/coaching-20261218
sha256sum -c settled.sha256
[[ "$(psql -v ON_ERROR_STOP=1 -Atc "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname not like 'pg_%' and n.nspname not in ('information_schema') and c.relkind in ('r','p','v','m','f')")" == 0 ]]
pg_restore --exit-on-error --single-transaction --no-owner --no-acl --role=thatcampus_sales_demo_owner --dbname="$PGDATABASE" settled.dump
psql -v ON_ERROR_STOP=1 -c 'BEGIN; SET LOCAL ROLE thatcampus_sales_demo_owner;' -f baseline-acl.sql -c 'COMMIT;'
psql -v ON_ERROR_STOP=1 -Atc "select json_build_object('schools',(select count(*) from schools),'users',(select count(*) from users),'learners',(select count(*) from students),'guardians',(select count(*) from guardian_relationships),'marks',(select count(*) from activity_attendance_entries),'unpublished_events',(select count(*) from event_outbox where published_at is null and dead_lettered_at is null),'notifications',(select count(*) from notifications),'sessions',(select count(*) from auth_sessions));"
