import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import pg from 'pg';

/**
 * Append a settled, API-created fictional institution to the dedicated sales
 * database. This is a transactional snapshot load, not replay of commands.
 * Existing sales institutions are protected by per-table before/after hashes. All
 * SQL row constraints and FK triggers remain active, and only explicitly
 * reviewed derived-write triggers are suspended inside the restore transaction.
 */
const fixture = process.argv[2] ?? 'school';
assert.ok(['school', 'institute'].includes(fixture), 'Choose the reviewed school or institute fixture');
const institute = fixture === 'institute';
const state = resolve(process.env.SALES_DEMO_STATE_DIR ?? (institute ? '../.runtime/sales-demo-institute' : '../.runtime/sales-demo-school'));
const coachingState = resolve(process.env.SALES_DEMO_COACHING_STATE_DIR ?? '../.runtime/sales-demo-coaching');
const localName = /^thatcampus_sales_demo_test_\d+$/;
const sourceName = (await readFile(join(state, 'database-name'), 'utf8')).trim();
const targetName = process.env.SALES_DEMO_APPEND_TARGET ?? (await readFile(join(state, 'append-rehearsal-db'), 'utf8')).trim();
const hosted = targetName === 'thatcampus_sales_demo_ready';
assert.ok(localName.test(sourceName) && targetName !== sourceName, 'Donor must be the exact disposable school database');
const rehearsalName = (await readFile(join(state, 'append-rehearsal-db'), 'utf8')).trim();
assert.ok(hosted ? process.env.SALES_DEMO_APPEND_HOSTED_APPROVED === '1' : targetName === rehearsalName && localName.test(targetName),
  'Refusing any target except the exact rehearsal or approved dedicated sales database');
const schoolState = JSON.parse(await readFile(join(state, 'foundation.json'), 'utf8'));
const coaching = JSON.parse(await readFile(join(coachingState, 'foundation.json'), 'utf8'));
const schoolId = schoolState.schoolId, coachingId = coaching.schoolId;
const existingInstitutions = [{id:coachingId,name:'Aaroh Learning Centre'}];
if(institute){
  const existingSchool=JSON.parse(await readFile(resolve('../.runtime/sales-demo-school/foundation.json'),'utf8'));
  existingInstitutions.push({id:existingSchool.schoolId,name:'Nirvaan Grove School'});
}
const donorInstitutionName = institute ? 'Meridian Institute of Engineering & Technology' : 'Nirvaan Grove School';
assert.ok(schoolId && existingInstitutions.every(item=>item.id && item.id!==schoolId), 'Expected distinct retained fixture institutions');
const baseRoles = institute ? ['owner','admin','teacher','student','reception','ops','counsellor','accounts','warden',
  'jk_admin','jk_teacher','jk_student','jk_ops','up_admin','up_teacher','up_student','up_ops'] : ['owner','admin','teacher','student','parent','reception','ops','counsellor'];
const expectedRoles = institute ? [...baseRoles,...['tn','jk','up'].flatMap(site=>Array.from({length:8},(_,index)=>`${site}_faculty${String(index+1).padStart(2,'0')}`))] : baseRoles;
assert.deepEqual(Object.keys(schoolState.actorUserIds).sort(), expectedRoles.sort());
const prefix = institute ? 'di' : 'ds';
const schoolEmails=expectedRoles.map(role=>`${prefix}${role==='owner'?'':`_${role}`}@thatcampus.com`).sort();
async function assertExistingInstitutions(){
  const current=(await target.query('SELECT id,name FROM public.schools ORDER BY name')).rows;
  assert.deepEqual(current,[...existingInstitutions].sort((a,b)=>a.name.localeCompare(b.name)));
}

const source = new pg.Client({host:'127.0.0.1', port:5432, database:sourceName});
const target = new pg.Client(hosted ? {
  host:'127.0.0.1', port:5448, database:targetName, user:'thatcampus_sales_demo_restore',
  password:JSON.parse(await readFile(join(coachingState, 'keys.json'),'utf8')).restorePassword,
  connectionTimeoutMillis:30_000,
} : {host:'127.0.0.1', port:5432, database:targetName});
const qi = name => '"' + name.replaceAll('"','""') + '"';
const pub = name => 'public.' + qi(name);
const hash = value => `encode(digest(COALESCE(string_agg(${value}, E'\\n' ORDER BY (${value}) COLLATE "C"),''), 'sha256'),'hex')`;

const immutableCatalogue = [
  'institution_activation_requirements','institution_capability_packs','progressive_onboarding_goal_catalog',
];
const registries = [
  ['model_capability_manifests','capability_key'],
  ['model_protocol_schema_definitions','schema_key'],
  ['model_semantic_type_definitions','type_key'],
];
const excluded = new Set([
  ...immutableCatalogue,...registries.map(([table]) => table),'node_schema_migrations',
  'auth_sessions','auth_account_tokens','api_rate_limit_buckets','event_maintenance_leases','event_delivery_cursor',
]);
const registryReferences = new Map([
  ['realm_model_contract_activations',['contract_id']],
  ['campus_model_entities',['semantic_type_definition_id']],
  ['campus_model_relationships',['semantic_type_definition_id']],
  ['campus_model_observations',['protocol_schema_definition_id','capability_manifest_id']],
]);
// Global surrogate sequences are owned by the destination database. The
// institute donor was seeded before a destination range was reserved. Shift
// only these allocation/order fields and their reviewed references in staged
// rows; keep the ordinary domain UUIDs, revisions and command hashes exact.
const instituteOffset = 1_000_000;
const instituteSequences = new Map([
  ['activity_attendance_audits','id'], ['activity_attendance_entry_revisions','id'],
  ['assessment_audits','id'], ['assessment_operation_audits','id'], ['assessment_result_revisions','id'],
  ['campus_model_command_outcomes','id'], ['campus_model_events','journal_sequence'],
  ['campus_model_observation_states','sequence'], ['event_outbox','sequence'],
  ['grading_report_audits','id'], ['resource_loans','issue_order'],
]);
const instituteNumericReferences = new Map([
  ...[...instituteSequences].map(([table,column])=>[table,[column]]),
  ['activity_attendance_context_details',['entry_revision_id']],
]);
const retainedTransitionTriggers = new Set([
  'campus_event_sessions.campus_event_session_location_scope',
  'schedule_periods.schedule_period_scope',
  'gate_visit_arrangement_revisions.gate_visit_revision_immutable',
  // The original event's authoritative transition has already been accepted;
  // the current-state delivery predicate may intentionally reject old events.
  'event_outbox.participation_event_source_scope',
  // Public refresh rows can refer to earlier rows in the same outbox, plus
  // accepted command outcomes and Core events that link back to that outbox.
  // The full retained graph only exists after the atomic multi-table insert.
  'event_outbox.resource_loan_refresh_scope',
  'event_outbox.teaching_session_refresh_scope',
  'event_outbox.facilities_event_scope',
  'event_outbox.accommodation_outbox_scope',
  'event_outbox.dining_event_source_guard',
  'event_outbox.campus_scene_event_source_guard',
  'event_outbox.gate_visit_event_source_guard',
  'event_outbox.campus_asset_event_scope',
  'event_outbox.gate_visit_sharing_event_source',
  'event_outbox.campus_date_event_source_guard',
  // The accepted invitation references the person, while the final person row
  // references that acceptance. Restore the retained cycle atomically and
  // independently recheck the exact accepted member invitation after insert.
  ...(institute?['school_people.explicit_person_account_binding_guard','fee_charge_batch_items.fee_charge_batch_item_source',
    'grading_scheme_offerings.grading_scheme_course_scope','accommodation_receipts.accommodation_receipt_authority',
    'facilities_repairs.facilities_repair_revision_complete']:[]),
]);
const replayFunctions = new Set([
  'provision_school_operational_realm','register_manual_institution_directory','seed_institution_activation',
  'seed_new_institution_governance','seed_assessment_operation_policy','seed_staff_responsibility_catalog',
  'seed_first_restricted_care_route','reconcile_campus_responsibility_write','chat_reconcile_class_source',
  'chat_matrix_enqueue_message','retain_campus_observation_state','fee_payment_active_reference_guard','release_corrected_payment_reference',
  // These validate an in-flight command/draft, which correctly no longer
  // exists once the retained immutable receipt or published plan is loaded.
  'dining_weekly_day_guard','guard_schedule_plan_expectation','guard_resource_loan_return_part',
]);

async function schema(client) {
  const rows = (await client.query(`SELECT c.relname AS name,a.attname AS column,
    format_type(a.atttypid,a.atttypmod) AS type,a.attgenerated AS generated,a.attidentity AS identity,
    EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid=c.oid AND i.indisprimary AND a.attnum=ANY(i.indkey)) AS primary
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
    WHERE n.nspname='public' AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum`)).rows;
  const result = new Map();
  for (const row of rows) {
    if (!result.has(row.name)) result.set(row.name, []);
    const {name,...column}=row; result.get(name).push(column);
  }
  return result;
}
async function inventory(client, names, selection=()=>({})) {
  const parts=names.map(name => {
    const {table=pub(name), where='', value='to_jsonb(t)::text'}=selection(name);
    return `SELECT '${name}' AS name,count(*)::int AS count,${hash(value)} AS hash FROM ${table} t ${where}`;
  });
  if(!parts.length)return new Map();
  const rows=(await client.query(parts.join(' UNION ALL '))).rows;
  return new Map(rows.map(({name,...row})=>[name,row]));
}
async function foreignKeys(client) {
  return (await client.query(`SELECT child.relname AS child,parent.relname AS parent,
    array_agg(ca.attname::text ORDER BY k.ordinality) AS child_columns,
    array_agg(pa.attname::text ORDER BY k.ordinality) AS parent_columns
    FROM pg_constraint constraint_row
      JOIN pg_class child ON child.oid=constraint_row.conrelid JOIN pg_class parent ON parent.oid=constraint_row.confrelid
      CROSS JOIN LATERAL unnest(constraint_row.conkey,constraint_row.confkey) WITH ORDINALITY AS k(child_number,parent_number,ordinality)
      JOIN pg_attribute ca ON ca.attrelid=child.oid AND ca.attnum=k.child_number
      JOIN pg_attribute pa ON pa.attrelid=parent.oid AND pa.attnum=k.parent_number
    WHERE constraint_row.contype='f' AND constraint_row.connamespace='public'::regnamespace
    GROUP BY constraint_row.oid,child.relname,parent.relname ORDER BY child.relname,parent.relname`)).rows;
}
const joinCondition = (left, leftCols, right, rightCols) => leftCols.map((column,index)=>`${left}.${qi(column)}=${right}.${qi(rightCols[index])}`).join(' AND ');

async function proveScope(tables, names, fks) {
  const proved = new Set();
  for(const name of names) {
    const columns=tables.get(name).map(column=>column.column);
    if(columns.includes('school_id') || name==='schools' || name==='institution_directory' || name==='operational_realms'){
      const column=columns.includes('school_id')?'school_id':name==='operational_realms'?'legacy_school_id':'id';
      const unscopedAuthAudit = name==='audit_events'
        ? "AND NOT (school_id IS NULL AND action LIKE 'auth.%' AND EXISTS(SELECT 1 FROM public.users u WHERE u.id=audit_events.actor_id))" : '';
      assert.equal((await source.query(`SELECT count(*)::int n FROM ${pub(name)} WHERE ${qi(column)} IS DISTINCT FROM $1::uuid ${unscopedAuthAudit}`,[schoolId])).rows[0].n,0,`Unrelated rows: ${name}`);
      proved.add(name);
    }
    if(name==='users') proved.add(name);
  }
  while(proved.size<names.length){
    let progress=false;
    for(const name of names.filter(candidate=>!proved.has(candidate))){
      const edges=fks.filter(fk=>fk.child!==fk.parent&&((fk.child===name&&proved.has(fk.parent))||(fk.parent===name&&proved.has(fk.child))));
      if(!edges.length)continue;
      const clauses=edges.map(fk=>fk.child===name
        ? `EXISTS(SELECT 1 FROM ${pub(fk.parent)} p WHERE ${joinCondition('t',fk.child_columns,'p',fk.parent_columns)})`
        : `EXISTS(SELECT 1 FROM ${pub(fk.child)} p WHERE ${joinCondition('t',fk.parent_columns,'p',fk.child_columns)})`);
      const unmatched=(await source.query(`SELECT count(*)::int n FROM ${pub(name)} t WHERE NOT (${clauses.join(' OR ')})`)).rows[0].n;
      if(unmatched===0){proved.add(name);progress=true;}
    }
    assert.ok(progress,`Unproved school ownership: ${names.filter(name=>!proved.has(name)).join(', ')}`);
  }
}

function insertionOrder(names, fks) {
  const pending=new Set(names), ordered=[];
  // The remaining intra-statement FK cycles are still validated at statement
  // completion. Prefer parents required by current-row validation triggers.
  const priority=['users','schools','institution_directory','operational_realms','execution_environment_namespaces','school_people',
    'school_memberships','parents','academic_calendars','institution_campuses','campus_spaces','academic_terms','class_sections',
    'students','guardian_school_profiles','guardian_relationships','staff_profiles','staff_responsibility_types','campus_model_entities','campus_model_agents',
    'campus_model_agent_endpoints','event_outbox','campus_model_authority_receipts','campus_model_commands','campus_model_events',
    ...(institute?['campus_visual_scenes','campus_scene_revisions','facilities_repairs','accommodation_places','accommodation_rooms',
      'accommodation_stays','accommodation_receipts','resource_loans','accommodation_access_loans']:[])];
  const rank=name=>priority.includes(name)?priority.indexOf(name):priority.length;
  while(pending.size){
    const available=[...pending].filter(name=>!fks.some(fk=>fk.child===name&&fk.parent!==name&&pending.has(fk.parent)));
    const candidates=(available.length?available:[...pending]).sort((a,b)=>rank(a)-rank(b)||a.localeCompare(b));
    const name=candidates[0]; pending.delete(name);ordered.push(name);
  }
  return ordered;
}

async function globalContracts() {
  const mapped = new Map();
  for (const [name,key] of registries) {
    const query=`SELECT id,namespace,${qi(key)} AS key,version,content_hash,status,to_jsonb(t)-ARRAY['id','created_at','activated_at','retired_at'] AS contract FROM ${pub(name)} t ORDER BY namespace,${qi(key)},version`;
    const before=(await source.query(query)).rows, after=(await target.query(query)).rows;
    assert.deepEqual(before.map(({id,...row})=>row),after.map(({id,...row})=>row),`Global contract differs: ${name}`);
    before.forEach((row,index)=>mapped.set(row.id,after[index].id));
  }
  const migrationQuery='SELECT name,checksum FROM public.node_schema_migrations ORDER BY name';
  assert.deepEqual((await source.query(migrationQuery)).rows,(await target.query(migrationQuery)).rows,'Migration checksums differ');
  return mapped;
}

let committed=false;
await source.connect(); await target.connect();
try{
  const donorZone=(await source.query("SELECT current_setting('TimeZone') zone")).rows[0].zone;
  const targetDefaultZone=(await target.query("SELECT current_setting('TimeZone') zone")).rows[0].zone;
  await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL DateStyle='ISO, YMD'; SET LOCAL jit=off");
  await source.query("SELECT set_config('TimeZone',$1,true)",[donorZone]);
  await target.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  if(hosted) await target.query('SET LOCAL ROLE thatcampus_sales_demo_owner');
  await target.query("SET LOCAL lock_timeout='8s'; SET LOCAL statement_timeout='240s'; SET LOCAL search_path=public,pg_temp; SET LOCAL DateStyle='ISO, YMD'; SET LOCAL jit=off");
  await target.query("SELECT set_config('TimeZone',$1,true)",[donorZone]);
  assert.equal((await source.query('SELECT current_database() db')).rows[0].db,sourceName);
  assert.equal((await target.query('SELECT current_database() db')).rows[0].db,targetName);
  const sourceSchools=(await source.query('SELECT id,name FROM public.schools')).rows;
  assert.deepEqual(sourceSchools,[{id:schoolId,name:donorInstitutionName}]);
  await assertExistingInstitutions();
  const accounts=(await source.query('SELECT id,email,is_active,email_verified_at IS NOT NULL verified FROM public.users ORDER BY email')).rows;
  assert.deepEqual(accounts.map(row=>row.email),schoolEmails);
  assert.deepEqual(accounts.map(row=>row.id).sort(),Object.values(schoolState.actorUserIds).sort());
  assert.ok(accounts.every(row=>row.is_active&&row.verified),'Only the exact active verified demo accounts are accepted');
  const status=(await source.query(`SELECT (SELECT count(*)::int FROM students) learners,(SELECT count(*)::int FROM guardian_relationships) guardians,
    (SELECT count(*)::int FROM staff_profiles WHERE status='active') staff,(SELECT count(*)::int FROM auth_sessions) sessions,
    (SELECT count(*)::int FROM event_outbox WHERE published_at IS NULL AND dead_lettered_at IS NULL) pending,
    (SELECT count(*)::int FROM event_outbox WHERE dead_lettered_at IS NOT NULL) dead_letters`)).rows[0];
  if(institute){
    assert.deepEqual({learners:status.learners,guardians:status.guardians,staff:status.staff},{learners:0,guardians:0,staff:76});
    const academic=(await source.query(`SELECT
      (SELECT count(DISTINCT person_id)::int FROM person_affiliations WHERE affiliation='learner') learners,
      (SELECT count(*)::int FROM institution_campuses WHERE status='active') campuses,
      (SELECT count(*)::int FROM participation_groups WHERE is_active) intakes,
      (SELECT count(*)::int FROM class_sections) legacy_classes,
      (SELECT count(*)::int FROM learning_offerings WHERE state='active') courses,
      (SELECT count(*)::int FROM learning_offering_enrollments WHERE ends_on IS NULL) course_enrollments`)).rows[0];
    assert.deepEqual(academic,{learners:1080,campuses:3,intakes:36,legacy_classes:0,courses:180,course_enrollments:5400});
    Object.assign(status,{courseLed:academic});
  }else assert.deepEqual({learners:status.learners,guardians:status.guardians,staff:status.staff},{learners:240,guardians:240,staff:24});
  assert.equal(status.dead_letters,0);
  if(hosted)assert.ok(status.pending===0&&status.sessions===0,'Hosted guard requires a fully settled, signed-out fixture');
  const nonPublicData=await source.query(`SELECT (SELECT count(*)::int FROM agent_campus_workflow.checkpoints) checkpoints,
    (SELECT count(*)::int FROM agent_campus_workflow.checkpoint_blobs) blobs,(SELECT count(*)::int FROM agent_campus_workflow.checkpoint_writes) writes`);
  assert.deepEqual(nonPublicData.rows[0],{checkpoints:0,blobs:0,writes:0},'Unexpected non-public workflow state in school fixture');
  const sourceSchema=await schema(source),targetSchema=await schema(target);
  assert.deepEqual([...sourceSchema],[...targetSchema],'Source and target public table schemas differ');
  const names=[...sourceSchema.keys()];
  const sourceInventory=await inventory(source,names);
  const initialGlobal=await inventory(target,immutableCatalogue);
  for(const name of immutableCatalogue)assert.deepEqual(sourceInventory.get(name),initialGlobal.get(name),`Global catalogue mismatch: ${name}`);
  const contracts=await globalContracts();
  const selected=names.filter(name=>sourceInventory.get(name).count>0&&!excluded.has(name));
  const shiftedSequenceNames=new Set();
  const auditOutcomeReference= institute && selected.includes('school_operations_audit');
  if(institute){
    const generated=(await source.query(`SELECT c.relname AS name,a.attname AS column,pg_get_serial_sequence('public.'||quote_ident(c.relname),a.attname) AS sequence
      FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE n.nspname='public' AND a.attnum>0
      AND (a.attidentity<>'' OR pg_get_expr(d.adbin,d.adrelid) LIKE 'nextval(%')`)).rows;
    for(const row of generated.filter(row=>selected.includes(row.name))){
      assert.equal(instituteSequences.get(row.name),row.column,`Unreviewed donor sequence: ${row.name}.${row.column}`);
      assert.match(row.sequence,/^public\.[a-z_]+_seq$/);shiftedSequenceNames.add(row.sequence.slice('public.'.length));
    }
    for(const name of ['campus_model_projection_checkpoints','campus_model_environment_projection_checkpoints','campus_model_projection_recovery_jobs','campus_model_projection_replay_quarantine'])
      assert.equal(sourceInventory.get(name).count,0,`Unreviewed replay cursor reference: ${name}`);
    assert.ok((await source.query('SELECT min(delivery_sequence)>10000000 AS reserved FROM event_outbox')).rows[0].reserved,'Donor publication cursor must have its separate reserved range');
    const auditReferences=(await source.query(`SELECT count(*)::int AS total,count(outcome.id)::int AS linked,
      count(*) FILTER(WHERE jsonb_typeof(audit.metadata->'model_command_outcome_id')='string')::int AS strings FROM school_operations_audit audit
      LEFT JOIN campus_model_command_outcomes outcome ON outcome.id=(audit.metadata->>'model_command_outcome_id')::bigint
      WHERE audit.metadata ? 'model_command_outcome_id'`)).rows[0];
    assert.equal(auditReferences.total,auditReferences.linked,'Every transported audit reference must resolve to its exact donor outcome');
    assert.equal(auditReferences.total,auditReferences.strings,'Retain the exact string type of the recorded outcome reference');
  }
  for(const table of ['assessment_evidence','chat_attachments','learning_assignment_files','leave_documents','teaching_session_materials']){
    assert.equal(sourceInventory.get(table)?.count??0,0,`External files need an independently verified transfer: ${table}`);
  }
  const fk=await foreignKeys(source);
  await proveScope(sourceSchema,selected,fk);
  const eventSourceTables=['learning_offerings','learning_assignments','learning_assignment_audience','learning_assignment_attempts',
    'learning_assignment_review_handovers','fee_charge_batches','fee_invoice_corrections','fee_payment_corrections'];
  const order=insertionOrder(selected,[...fk,...eventSourceTables.map(parent=>({child:'event_outbox',parent})),
    // Shared asset impact is admissible only after its exact publication exists.
    ...(institute?[
      {child:'facilities_repairs',parent:'campus_scene_revisions'},
      {child:'assessments',parent:'learning_offering_academic_contexts'},
      {child:'assessment_results',parent:'learning_offering_enrollments'},
      {child:'assessment_results',parent:'assessment_sitting_candidates'},
      {child:'grading_scheme_subjects',parent:'grading_scheme_offerings'},
    ]:[])]);
  const stages=new Map(),mappedHashes=new Map(),rowCount=selected.reduce((total,name)=>total+sourceInventory.get(name).count,0);
  console.log(`Read ${rowCount} school-owned rows in ${selected.length} tables; scope proved.`);
  for(const [index,name] of order.entries()){
    const stage=qi(`school_append_${index}`), columns=sourceSchema.get(name);
    assert.ok(columns.some(column=>column.primary),`Imported table has no primary key: ${name}`);
    stages.set(name,stage);
    await target.query(`CREATE TEMP TABLE ${stage} ON COMMIT DROP AS SELECT * FROM ${pub(name)} WITH NO DATA;
      ALTER TABLE ${stage} ADD COLUMN _school_append_order bigint GENERATED ALWAYS AS IDENTITY`);
    // Parent spaces must be supplied before children. All other rows maintain
    // the source's physical row order within a single read-only snapshot.
    const numericColumns=institute?instituteNumericReferences.get(name)??[]:[];
    const shiftedAudit=auditOutcomeReference&&name==='school_operations_audit';
    let rowJson='to_jsonb(t)';
    if(numericColumns.length)rowJson+=`||jsonb_build_object(${numericColumns.flatMap(column=>[`'${column}'`,`t.${qi(column)}+${instituteOffset}`]).join(',')})`;
    if(shiftedAudit)rowJson+=`||CASE WHEN t.metadata ? 'model_command_outcome_id' THEN jsonb_build_object('metadata',jsonb_set(t.metadata,'{model_command_outcome_id}',to_jsonb(((t.metadata->>'model_command_outcome_id')::bigint+${instituteOffset})::text))) ELSE '{}'::jsonb END`;
    let query=`SELECT (${rowJson})::text AS row FROM ${pub(name)} t ORDER BY t.ctid`;
    if(name==='campus_spaces')query=`WITH RECURSIVE tree AS (SELECT t.id,0 AS depth FROM ${pub(name)} t WHERE parent_space_id IS NULL
      UNION ALL SELECT t.id,tree.depth+1 FROM ${pub(name)} t JOIN tree ON tree.id=t.parent_space_id)
      SELECT to_jsonb(t)::text AS row FROM ${pub(name)} t JOIN tree USING(id) ORDER BY tree.depth,t.ctid`;
    if(name==='institution_campuses'&&columns.some(column=>column.column==='parent_campus_id'))query=`WITH RECURSIVE tree AS (SELECT t.id,0 AS depth FROM ${pub(name)} t WHERE parent_campus_id IS NULL
      UNION ALL SELECT t.id,tree.depth+1 FROM ${pub(name)} t JOIN tree ON tree.id=t.parent_campus_id)
      SELECT to_jsonb(t)::text AS row FROM ${pub(name)} t JOIN tree USING(id) ORDER BY tree.depth,t.ctid`;
    const rows=(await source.query(query)).rows.map(({row})=>row);
    assert.equal(rows.length,sourceInventory.get(name).count,`Source traversal incomplete: ${name}`);
    const sourceReferences=[...contracts.keys()].filter(id=>contracts.get(id)!==id);
    const referenceColumns=registryReferences.get(name)??[];
    for(const [i,row] of rows.entries()){
      const matches=sourceReferences.filter(id=>row.includes(id));
      if(!matches.length)continue;
      const payload=JSON.parse(row);
      for(const id of matches){
        const expectedOccurrences=referenceColumns.filter(column=>payload[column]===id).length;
        assert.ok(expectedOccurrences>0&&row.split(id).length-1===expectedOccurrences,`Unreviewed global registry reference in ${name}`);
        rows[i]=rows[i].replaceAll(id,contracts.get(id));
      }
    }
    if(referenceColumns.length||numericColumns.length||shiftedAudit){
      const sorted=rows.map(row=>Buffer.from(row,'utf8')).sort(Buffer.compare);
      const digest=createHash('sha256');
      sorted.forEach((row,index)=>{if(index)digest.update('\n');digest.update(row);});
      mappedHashes.set(name,{count:rows.length,hash:digest.digest('hex')});
    }
    const cols=columns.map(column=>qi(column.column)).join(',');
    // Bound both row count and payload size, avoiding hundreds of small WAN
    // round trips for a large fixture while keeping staged rows identical.
    for(let offset=0;offset<rows.length;){
      let end=offset,bytes=2;
      while(end<rows.length&&end-offset<2000){
        const size=Buffer.byteLength(rows[end],'utf8')+1;
        if(end>offset&&bytes+size>4*1024*1024)break;
        bytes+=size;end++;
      }
      await target.query(`INSERT INTO ${stage} (${cols}) SELECT ${cols} FROM jsonb_populate_recordset(NULL::${pub(name)},$1::jsonb)`,
        ['['+rows.slice(offset,end).join(',')+']']);
      offset=end;
    }
    if(institute&&((index+1)%25===0||index+1===order.length))console.log(`Staged ${index+1}/${order.length} tables`);
  }
  const staged=await inventory(target,selected,name=>({table:stages.get(name),value:"(to_jsonb(t)-'_school_append_order')::text"}));
  for(const name of selected)assert.deepEqual(staged.get(name),mappedHashes.get(name)??sourceInventory.get(name),`Staged source mismatch: ${name}`);
  const eventProofSql=`WITH evidence AS (
    SELECT id::text AS key,COALESCE(event_source_is_valid(school_id,event_type,aggregate_type,aggregate_id,payload),false)::text AS valid
    FROM public.event_outbox WHERE school_id=$1::uuid), audience AS (
    SELECT event.id::text||':'||recipient::text AS key,
      COALESCE(event_user_is_authorized(event.school_id,event.event_type,event.payload,recipient),false)::text AS valid
      FROM public.event_outbox event CROSS JOIN LATERAL unnest(event.audience_user_ids) recipient
      WHERE event.school_id=$1::uuid AND (event.event_type LIKE 'resources.%'
        OR event.event_type LIKE 'facilities.%' OR event.event_type LIKE 'dining.%'
        OR event.event_type LIKE 'accommodation.%' OR event.event_type LIKE 'campus_scenes.%'
        OR event.event_type LIKE 'gate.visit%' OR event.event_type LIKE 'campus_assets.%'
        OR event.event_type LIKE 'campus_dates.%'))
    SELECT (SELECT count(*)::int FROM evidence) source_count,
      (SELECT count(*)::int FROM evidence WHERE valid='true') valid_source_count,
      (SELECT ${hash("key||':'||valid")} FROM evidence) source_hash,
      (SELECT count(*)::int FROM audience) audience_count,
      (SELECT count(*)::int FROM audience WHERE valid='true') valid_audience_count,
      (SELECT ${hash("key||':'||valid")} FROM audience) audience_hash`;
  async function evaluateEventProof(client){
    if(!institute)return (await client.query(eventProofSql,[schoolId])).rows[0];
    const evidence=(await client.query(`WITH evidence AS MATERIALIZED (
      SELECT id::text AS key,COALESCE(event_source_is_valid(school_id,event_type,aggregate_type,aggregate_id,payload),false)::text AS valid
      FROM public.event_outbox WHERE school_id=$1::uuid)
      SELECT count(*)::int AS source_count,count(*) FILTER(WHERE valid='true')::int AS valid_source_count,${hash("key||':'||valid")} AS source_hash FROM evidence`,[schoolId])).rows[0];
    const verdicts=[];
    // Bound each native recipient evaluation to its module's source events.
    // Recombine the exact verdict list using the same byte-order digest as
    // the previous query, with no role or event omitted.
    const groups=['resources.%','facilities.%','dining.%','accommodation.%','campus_scenes.%','gate.visit%','campus_assets.%','campus_dates.%'];
    for(const prefix of groups){
      const rows=(await client.query(`SELECT event.id::text||':'||recipient::text AS key,
        COALESCE(event_user_is_authorized(event.school_id,event.event_type,event.payload,recipient),false)::text AS valid
        FROM public.event_outbox event CROSS JOIN LATERAL unnest(event.audience_user_ids) recipient
        WHERE event.school_id=$1::uuid AND event.event_type LIKE $2`,[schoolId,prefix])).rows;
      verdicts.push(...rows);
    }
    const values=verdicts.map(row=>`${row.key}:${row.valid}`).sort();
    const digest=createHash('sha256').update(values.join('\n')).digest('hex');
    return {...evidence,audience_count:verdicts.length,valid_audience_count:verdicts.filter(row=>row.valid==='true').length,audience_hash:digest};
  }
  // Evaluate the immutable donor's source/recipient predicates before locking
  // the destination business tables. The read-only donor snapshot is unchanged.
  const eventProof=await evaluateEventProof(source);
  if(hosted&&institute){
    const rehearsal=JSON.parse(await readFile(join(state,'append-rehearsal-receipt.json'),'utf8'));
    assert.equal(rehearsal.committed,true);assert.equal(rehearsal.schoolId,schoolId);
    assert.deepEqual(eventProof,rehearsal.eventProof,'Bounded donor event verdicts differ from the completed rehearsal');
  }
  let runtimeEventProof=eventProof;
  if(targetDefaultZone!==donorZone){
    await source.query("SELECT set_config('TimeZone',$1,true)",[targetDefaultZone]);
    runtimeEventProof=await evaluateEventProof(source);
    assert.deepEqual(runtimeEventProof,eventProof,'Native event-source or recipient authorization differs between donor and target runtime clocks');
    await source.query("SELECT set_config('TimeZone',$1,true)",[donorZone]);
  }
  // Staging has used only session-local temporary objects. Lock business
  // rows only when all donor rows have already been validated and staged.
  await target.query(`LOCK TABLE ${names.map(pub).join(', ')} IN SHARE ROW EXCLUSIVE MODE`);
  await assertExistingInstitutions();
  const baseline=await inventory(target,names);
  if(institute){
    for(const [name,column] of instituteSequences){
      assert.ok((await target.query(`SELECT COALESCE(max(${qi(column)}),0)<${instituteOffset} AS free FROM ${pub(name)}`)).rows[0].free,`Destination allocation range is occupied: ${name}`);
    }
    assert.ok((await target.query('SELECT last_sequence<10000000 AS free FROM event_delivery_cursor WHERE singleton')).rows[0].free,'Destination publication range is occupied');
  }
  for(const name of immutableCatalogue)assert.deepEqual(sourceInventory.get(name),baseline.get(name),`Global catalogue mismatch: ${name}`);
  assert.deepEqual(await globalContracts(),contracts,'Registry changed during staging');
  const triggers=(await target.query(`SELECT c.relname AS name,t.tgname AS trigger,p.proname AS function,t.tgenabled AS enabled
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc p ON p.oid=t.tgfoid
    WHERE NOT t.tgisinternal AND c.relnamespace='public'::regnamespace AND t.tgtype & 4=4 ORDER BY c.relname,t.tgname`)).rows
    .filter(item=>selected.includes(item.name)&&(replayFunctions.has(item.function)||retainedTransitionTriggers.has(item.name+'.'+item.trigger)));
  for(const item of triggers){
    assert.equal(item.enabled,'O',`Unexpected existing trigger setting: ${item.name}.${item.trigger}`);
    await target.query(`ALTER TABLE ${pub(item.name)} DISABLE TRIGGER ${qi(item.trigger)}`);
  }
  const ctes=order.map((name,index)=>{
    const columns=sourceSchema.get(name).filter(column=>!column.generated);
    const cols=columns.map(column=>qi(column.column)).join(',');
    const from=stages.get(name);
    const dependency=index?` CROSS JOIN (SELECT count(*) AS count FROM ins_${index-1}) prior WHERE prior.count>=0`:'';
    return `ins_${index} AS (INSERT INTO ${pub(name)} (${cols}) ${columns.some(column=>column.identity)?'OVERRIDING SYSTEM VALUE':''}
      SELECT ${columns.map(column=>'s.'+qi(column.column)).join(',')} FROM ${from} s ${dependency} ORDER BY s._school_append_order RETURNING 1)`;
  });
  const inserted=(await target.query(`WITH ${ctes.join(',')} SELECT ${order.map((name,index)=>`(SELECT count(*)::int FROM ins_${index}) AS ${qi(name)}`).join(',')}`)).rows[0];
  for(const name of order)assert.equal(inserted[name],staged.get(name).count,`Wrong insert count: ${name}`);
  // Force deferred FK/check/constraint-trigger validation before re-enabling
  // the replay-only triggers: PostgreSQL refuses ALTER with deferred events.
  await target.query('SET CONSTRAINTS ALL IMMEDIATE');
  for(const item of triggers)await target.query(`ALTER TABLE ${pub(item.name)} ENABLE TRIGGER ${qi(item.trigger)}`);
  if(institute){
    // Bulk insert changes cardinalities several-fold. Refresh planner statistics
    // inside the transaction so native permission predicates use the retained
    // graph's actual sizes, without changing any business record.
    await target.query(`ANALYZE ${selected.map(pub).join(', ')}`);
    console.log('Inserted, validated constraints and refreshed imported-table statistics');
  }
  const donorMatch=name=>{const pk=sourceSchema.get(name).filter(column=>column.primary).map(column=>column.column);
    return `EXISTS(SELECT 1 FROM ${stages.get(name)} s WHERE ${joinCondition('t',pk,'s',pk)})`;};
  const added=await inventory(target,selected,name=>({where:`WHERE ${donorMatch(name)}`}));
  for(const name of selected)assert.deepEqual(added.get(name),staged.get(name),`Appended row mismatch: ${name}`);
  if(institute){
    // Invert the transport-only numeric maps and compare exact original row hashes
    // (none of these tables uses remapped catalogue UUIDs).
    const shifted=selected.filter(name=>instituteNumericReferences.has(name)||name==='school_operations_audit');
    const restored=await inventory(target,shifted,name=>{
      assert.ok(!registryReferences.has(name));
      const columns=instituteNumericReferences.get(name)??[];
      let value='to_jsonb(t)';
      if(columns.length)value+=`||jsonb_build_object(${columns.flatMap(column=>[`'${column}'`,`t.${qi(column)}-${instituteOffset}`]).join(',')})`;
      if(name==='school_operations_audit')value+=`||CASE WHEN t.metadata ? 'model_command_outcome_id' THEN jsonb_build_object('metadata',jsonb_set(t.metadata,'{model_command_outcome_id}',to_jsonb(((t.metadata->>'model_command_outcome_id')::bigint-${instituteOffset})::text))) ELSE '{}'::jsonb END`;
      return {where:`WHERE ${donorMatch(name)}`,value:`(${value})::text`};
    });
    for(const name of shifted)assert.deepEqual(restored.get(name),sourceInventory.get(name),`Original donor identity map mismatch: ${name}`);
    assert.equal((await target.query(`SELECT count(*)::int AS violations FROM school_operations_audit audit
      WHERE audit.school_id=$1::uuid AND audit.metadata ? 'model_command_outcome_id' AND NOT EXISTS(SELECT 1 FROM campus_model_command_outcomes outcome
      JOIN campus_model_commands command ON command.id=outcome.command_id
      WHERE outcome.id=(audit.metadata->>'model_command_outcome_id')::bigint AND command.school_id=audit.school_id)`,[schoolId])).rows[0].violations,0);
  }
  // Re-evaluate native source and authorization predicates against the full
  // retained graph on both databases. Historical envelopes may no longer be
  // current; the target must preserve the exact source verdict for each row.
  const retainedScopeChecks=[
    `SELECT count(*)::int AS violations FROM public.schedule_periods period JOIN public.schedule_versions version ON version.id=period.version_id
      WHERE version.school_id=$1::uuid AND (period.subject_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.subjects subject WHERE subject.id=period.subject_id AND subject.school_id=version.school_id)
      OR period.teacher_user_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.school_memberships member WHERE member.user_id=period.teacher_user_id AND member.school_id=version.school_id AND member.role='staff'))`,
    `SELECT count(*)::int AS violations FROM public.dining_weekly_days day JOIN public.dining_weekly_plans plan ON plan.id=day.plan_id
      WHERE day.school_id=$1::uuid AND (day.school_id<>plan.school_id OR day.space_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.campus_spaces place WHERE place.school_id=day.school_id AND place.id=day.space_id))`,
    `SELECT count(*)::int AS violations FROM public.schedule_plan_groups expectation JOIN public.schedule_versions version ON version.id=expectation.version_id
      WHERE expectation.school_id=$1::uuid AND (expectation.school_id<>version.school_id OR CASE expectation.group_kind
        WHEN 'class' THEN NOT EXISTS(SELECT 1 FROM public.class_sections target WHERE target.school_id=version.school_id AND target.id=expectation.group_id)
        WHEN 'team' THEN NOT EXISTS(SELECT 1 FROM public.campus_model_agents target WHERE target.school_id=version.school_id AND target.id=expectation.group_id AND target.agent_kind='team')
        ELSE NOT EXISTS(SELECT 1 FROM public.participation_groups target WHERE target.school_id=version.school_id AND target.id=expectation.group_id) END)`,
    `SELECT count(*)::int AS violations FROM public.schedule_plan_people expectation JOIN public.schedule_versions version ON version.id=expectation.version_id
      WHERE expectation.school_id=$1::uuid AND (expectation.school_id<>version.school_id OR NOT EXISTS(SELECT 1 FROM public.school_people person WHERE person.school_id=expectation.school_id AND person.id=expectation.person_id))`,
    `SELECT count(*)::int AS violations FROM public.resource_loan_receipt_parts part WHERE part.school_id=$1::uuid AND NOT EXISTS(
      SELECT 1 FROM public.resource_loan_receipts receipt JOIN public.campus_model_commands command ON command.id=receipt.command_id
        AND command.school_id=receipt.school_id AND command.state='accepted' WHERE receipt.id=part.receipt_id AND receipt.school_id=part.school_id
        AND receipt.loan_id=part.loan_id AND receipt.action IN('return_recorded','return_corrected'))`,
  ];
  for(const check of retainedScopeChecks)assert.equal((await target.query(check,[schoolId])).rows[0].violations,0,'Retained snapshot failed source scope check');
  if(institute){
    // A restored repair is the current revision, not its original INSERT. Its
    // first receipt must match the intake rule, and the final receipt and Core
    // event must match the exact current owner, state and revision.
    const repairProof=`SELECT count(*)::int AS repairs,count(*) FILTER(WHERE initial.coordinator_person_id=rule.handler_person_id
      AND final.state=repair.state AND final.wait_reason IS NOT DISTINCT FROM repair.wait_reason
      AND final.expected_finish_at IS NOT DISTINCT FROM repair.expected_finish_at AND final.handler_person_id=repair.handler_person_id
      AND final.verifier_person_id=repair.verifier_person_id AND final.coordinator_person_id=repair.coordinator_person_id
      AND final.external_assignment_id IS NOT DISTINCT FROM repair.external_assignment_id AND final.recorded_at=repair.updated_at
      AND EXISTS(SELECT 1 FROM campus_model_events event WHERE event.id::text=repair.coordination_receipt->>'event_id' AND event.school_id=repair.school_id
        AND event.source_domain='facilities' AND event.source_record_id=repair.id::text AND event.source_revision=repair.revision
        AND event.source_revision::text=repair.coordination_receipt->>'source_revision')
      AND (repair.external_assignment_id IS NULL OR EXISTS(SELECT 1 FROM facilities_external_assignments access
        WHERE access.id=repair.external_assignment_id AND access.repair_id=repair.id AND access.school_id=repair.school_id))
      AND NOT EXISTS(SELECT 1 FROM facilities_repair_receipts changed JOIN facilities_repair_receipts previous
        ON previous.school_id=changed.school_id AND previous.repair_id=changed.repair_id AND previous.revision=changed.revision-1
        WHERE changed.school_id=repair.school_id AND changed.repair_id=repair.id
        AND (changed.handler_person_id,changed.verifier_person_id,changed.coordinator_person_id) IS DISTINCT FROM
          (previous.handler_person_id,previous.verifier_person_id,previous.coordinator_person_id)
        AND NOT (changed.action IN('assigned','external_ready','external_ended')
        AND (changed.handler_person_id IS NOT DISTINCT FROM previous.handler_person_id OR changed.previous_handler_person_id=previous.handler_person_id)
        AND (changed.verifier_person_id IS NOT DISTINCT FROM previous.verifier_person_id OR changed.previous_verifier_person_id=previous.verifier_person_id)
        AND (changed.coordinator_person_id IS NOT DISTINCT FROM previous.coordinator_person_id OR changed.previous_coordinator_person_id=previous.coordinator_person_id))))::int AS exact
      FROM facilities_repairs repair JOIN facilities_intake_rules rule ON rule.school_id=repair.school_id AND rule.id=repair.rule_id
      JOIN facilities_repair_receipts initial ON initial.school_id=repair.school_id AND initial.repair_id=repair.id AND initial.revision=1
      JOIN facilities_repair_receipts final ON final.school_id=repair.school_id AND final.repair_id=repair.id AND final.revision=repair.revision
      WHERE repair.school_id=$1::uuid`;
    const repairs=(await source.query(repairProof,[schoolId])).rows[0];assert.deepEqual(repairs,{repairs:15,exact:15});
    assert.deepEqual((await target.query(repairProof,[schoolId])).rows[0],repairs);
    // The initial offer receipt observes the offered state; the final stay can
    // already be accepted. Recheck its historical receipt state and each exact
    // actor, prior revision, arrangement, owner and accepted command.
    const accommodationProof=`SELECT count(*)::int AS receipts,count(*) FILTER(WHERE command.state='accepted' AND command.school_id=stay.school_id
      AND campus_model_account_person_is_active(receipt.school_id,receipt.actor_user_id,receipt.actor_person_id,receipt.recorded_at)
      AND receipt.arrangement_basis=stay.arrangement_basis AND CASE receipt.action
        WHEN 'offered' THEN receipt.revision=1 AND receipt.state='offered' AND stay.arrangement_basis='resident_offer'
          AND accommodation_actor_can_manage(receipt.school_id,receipt.actor_user_id) AND receipt.actor_user_id=stay.recorded_by_user_id
        WHEN 'allocated' THEN receipt.revision=1 AND receipt.state='accepted' AND stay.arrangement_basis='coordinator_allocation'
          AND receipt.accepted_at=receipt.recorded_at AND accommodation_actor_can_manage(receipt.school_id,receipt.actor_user_id)
          AND receipt.actor_user_id=stay.recorded_by_user_id
        WHEN 'accepted' THEN previous.revision IS NOT NULL AND receipt.actor_person_id=stay.resident_person_id
        WHEN 'moved_in' THEN previous.revision IS NOT NULL AND receipt.actor_person_id=previous.recorder_person_id AND receipt.actual_move_in_at IS NOT NULL
        WHEN 'access_linked' THEN previous.revision IS NOT NULL AND receipt.actor_person_id IN(previous.coordinator_person_id,previous.recorder_person_id)
        ELSE false END)::int AS exact
      FROM accommodation_receipts receipt JOIN accommodation_stays stay ON stay.id=receipt.stay_id AND stay.school_id=receipt.school_id
      JOIN campus_model_commands command ON command.id=receipt.command_id
      LEFT JOIN accommodation_receipts previous ON previous.school_id=receipt.school_id AND previous.stay_id=receipt.stay_id AND previous.revision=receipt.revision-1
      WHERE receipt.school_id=$1::uuid`;
    const accommodation=(await source.query(accommodationProof,[schoolId])).rows[0];assert.deepEqual(accommodation,{receipts:180,exact:180});
    assert.deepEqual((await target.query(accommodationProof,[schoolId])).rows[0],accommodation);
    const custodyProof=`SELECT count(*)::int AS links,count(*) FILTER(WHERE EXISTS(SELECT 1 FROM accommodation_stays stay
      JOIN accommodation_receipts receipt ON receipt.school_id=stay.school_id AND receipt.stay_id=stay.id AND receipt.revision=link.receipt_revision AND receipt.action='access_linked'
      JOIN resource_loans loan ON loan.school_id=stay.school_id AND loan.id=link.loan_id AND loan.borrower_person_id=stay.resident_person_id
      JOIN campus_model_commands command ON command.id=receipt.command_id AND command.school_id=stay.school_id AND command.state='accepted'
      WHERE stay.school_id=link.school_id AND stay.id=link.stay_id AND stay.state IN('offered','accepted') AND stay.access_mode<>'no_tracked_item'
      AND link.return_required=(stay.access_mode='tracked_required')))::int AS exact FROM accommodation_access_loans link WHERE link.school_id=$1::uuid`;
    const links=(await source.query(custodyProof,[schoolId])).rows[0];assert.deepEqual(links,{links:3,exact:3});
    assert.deepEqual((await target.query(custodyProof,[schoolId])).rows[0],links);
    // These active report schemes accepted their course selections while drafts.
    // Retain the published scheme and independently recheck exact term,
    // programme, course and subject/credit scope against both graphs.
    const gradingProof=`SELECT count(*)::int AS mappings,count(*) FILTER(WHERE scheme.context_kind='learning_offering' AND scheme.status='active'
      AND binding.term_id=scheme.term_id AND (binding.programme_key IS NULL OR scheme.programme_key IS NULL OR binding.programme_key=scheme.programme_key)
      AND EXISTS(SELECT 1 FROM grading_scheme_subjects subject WHERE subject.school_id=scheme.school_id AND subject.scheme_id=scheme.id
        AND subject.offering_id=selected.offering_id AND (subject.subject_id,subject.course_code,subject.credits) IS NOT DISTINCT FROM (binding.subject_id,binding.course_code,binding.credits)))::int AS exact
      FROM grading_scheme_offerings selected JOIN grading_schemes scheme ON scheme.id=selected.scheme_id AND scheme.school_id=selected.school_id
      JOIN learning_offering_academic_contexts binding ON binding.school_id=selected.school_id AND binding.offering_id=selected.offering_id WHERE selected.school_id=$1::uuid`;
    const reportProof=(await source.query(gradingProof,[schoolId])).rows[0];assert.deepEqual(reportProof,{mappings:180,exact:180});
    assert.deepEqual((await target.query(gradingProof,[schoolId])).rows[0],reportProof);
    // Accepted batch items previously passed the pending-command trigger. Its
    // deferred completeness guard remains enabled; recheck every immutable
    // invoice and exact accepted Finance command against the retained graph.
    const feeBatchProof=`SELECT count(*)::int AS items,count(*) FILTER(WHERE EXISTS(
      SELECT 1 FROM fee_charge_batches b JOIN campus_model_commands c ON c.id=b.command_id
      JOIN fee_invoices i ON i.school_id=b.school_id AND i.id=item.invoice_id AND i.person_id=item.person_id
      WHERE b.school_id=item.school_id AND b.id=item.batch_id AND c.state='accepted' AND c.school_id=b.school_id AND c.source_domain='finance'
      AND c.command_type='finance.charge_batch.issue' AND c.handler_key='finance.charge_batch' AND c.handler_version=1
      AND item.ordinal<=b.person_count AND i.selected_person_revision=item.selected_person_revision
      AND i.reference=item.reference AND i.reference=b.reference||'/'||lpad(item.ordinal::text,3,'0')
      AND i.amount_paise=b.amount_paise AND i.description=b.description AND i.due_on=b.due_on AND i.created_by=b.created_by))::int AS accepted
      FROM fee_charge_batch_items item WHERE item.school_id=$1::uuid`;
    const feeProof=(await source.query(feeBatchProof,[schoolId])).rows[0];assert.deepEqual(feeProof,{items:1134,accepted:1134});
    assert.deepEqual((await target.query(feeBatchProof,[schoolId])).rows[0],feeProof);
    const sharedAssetProof=`SELECT count(*)::int AS reports,count(*) FILTER(WHERE campus_asset_is_published(repair.school_id,item.campus_id,repair.holding_id))::int AS published
      FROM facilities_repairs repair JOIN campus_resource_holdings item ON item.id=repair.holding_id AND item.school_id=repair.school_id
      WHERE repair.school_id=$1::uuid AND repair.asset_impact IS NOT NULL`;
    const assetProof=(await source.query(sharedAssetProof,[schoolId])).rows[0];
    assert.deepEqual(assetProof,{reports:9,published:9});
    assert.deepEqual((await target.query(sharedAssetProof,[schoolId])).rows[0],assetProof);
    const personBindingProof=`SELECT count(*)::int AS bindings,count(*) FILTER(WHERE EXISTS(
      SELECT 1 FROM school_invitations invitation JOIN users account ON account.id=invitation.accepted_by_user_id
      JOIN school_memberships membership ON membership.school_id=invitation.school_id AND membership.user_id=account.id
      WHERE invitation.school_id=person.school_id AND invitation.person_id=person.id AND invitation.accepted_by_user_id=person.account_user_id
        AND invitation.accepted_at IS NOT NULL AND invitation.role='member' AND invitation.source='school'
        AND account.is_active AND account.email_verified_at IS NOT NULL AND membership.is_active AND membership.role='member'))::int AS accepted
      FROM school_people person WHERE person.school_id=$1::uuid AND person.account_user_id IS NOT NULL`;
    const sourceProof=(await source.query(personBindingProof,[schoolId])).rows[0];
    assert.deepEqual(sourceProof,{bindings:3,accepted:3});
    assert.deepEqual((await target.query(personBindingProof,[schoolId])).rows[0],sourceProof);
  }
  assert.deepEqual(await evaluateEventProof(target),eventProof,'Native event-source or recipient-authorization verdict changed');
  if(institute)console.log('Exact source and recipient verdicts matched');
  // Check the destination's normal runtime timezone separately without
  // changing database settings or any existing signed JSON receipt.
  if(targetDefaultZone!==donorZone){
    await target.query("SELECT set_config('TimeZone',$1,true)",[targetDefaultZone]);
    assert.deepEqual(await evaluateEventProof(target),runtimeEventProof,'Runtime event-source or recipient-authorization verdict changed');
    if(institute)console.log('Destination runtime-timezone verdicts matched');
    await target.query("SELECT set_config('TimeZone',$1,true)",[donorZone]);
  }
  const untouched=names.filter(name=>name!=='event_delivery_cursor');
  const currentCoaching=await inventory(target,untouched,name=>({where:selected.includes(name)?`WHERE NOT ${donorMatch(name)}`:''}));
  for(const name of untouched)assert.deepEqual(currentCoaching.get(name),baseline.get(name),`Existing target row changed: ${name}`);
  const cursors=(await source.query('SELECT last_sequence,replay_floor FROM public.event_delivery_cursor WHERE singleton')).rows[0];
  await target.query('UPDATE public.event_delivery_cursor SET last_sequence=GREATEST(last_sequence,$1::bigint) WHERE singleton',[cursors.last_sequence]);
  assert.ok((await target.query('SELECT cursor.last_sequence>=COALESCE((SELECT max(delivery_sequence) FROM public.event_outbox),0) AS valid FROM public.event_delivery_cursor cursor WHERE singleton')).rows[0].valid,
    'Delivery cursor must cover all retained published events');
  const sequenceNames=(await source.query("SELECT sequencename FROM pg_sequences WHERE schemaname='public' ORDER BY sequencename")).rows.map(row=>row.sequencename);
  const sequenceUpdates=[];
  for(const name of sequenceNames){
    const query=`SELECT last_value,is_called FROM ${pub(name)}`;
    const donor=(await source.query(query)).rows[0],dest=(await target.query(query)).rows[0];
    const donorNext=BigInt(donor.last_value)+(donor.is_called?1n:0n)+(shiftedSequenceNames.has(name)?BigInt(instituteOffset):0n),destNext=BigInt(dest.last_value)+(dest.is_called?1n:0n);
    if(donor.is_called&&donorNext>destNext){await target.query(`ALTER SEQUENCE ${pub(name)} RESTART WITH ${donorNext.toString()}`);sequenceUpdates.push({name,next:donorNext.toString()});}
  }
  await target.query('COMMIT'); committed=true;
  const receipt={fixture,source:sourceName,target:targetName,schoolId,coachingId,existingInstitutions,hosted,status,rows:rowCount,tables:selected.length,
    transferCounts:Object.fromEntries([...selected].map(name=>[name,{...added.get(name),sourceHash:sourceInventory.get(name).hash}])),
    mappedGlobalContractIds:[...contracts].filter(([a,b])=>a!==b).length, replayTriggers:triggers,
    existingTargetTablesVerified:untouched.length,eventProof,runtimeEventProof,donorZone,targetDefaultZone,sequenceUpdates,cursor:cursors.last_sequence,
    ...(institute?{verifiedNumericAllocationOffset:instituteOffset,shiftedSequences:[...shiftedSequenceNames],originalIdentityHashesVerified:true}:{}),committed:true};
  const receiptPath=process.env.SALES_DEMO_APPEND_RECEIPT??join(state,'append-rehearsal-receipt.json');
  await writeFile(receiptPath,JSON.stringify(receipt,null,2)+'\n',{mode:0o600});
  console.log(JSON.stringify({source:sourceName,target:targetName,schoolId,rows:rowCount,tables:selected.length,existingTargetTablesVerified:untouched.length,settled:status.pending===0&&status.sessions===0,receiptPath}));
} catch(error){
  if(!committed)await target.query('ROLLBACK').catch(()=>{});
  throw error;
} finally{
  await source.query('ROLLBACK').catch(()=>{});
  await Promise.allSettled([source.end(),target.end()]);
}
