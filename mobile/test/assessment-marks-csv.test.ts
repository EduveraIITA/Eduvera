import test from 'node:test';
import assert from 'node:assert/strict';
import type { AssessmentResult } from '../../packages/contracts/src/assessments';
import { readAssessmentMarksCsv } from '../src/lib/assessment-marks-csv';
const records = [{ id: 'one', outcome: 'unrecorded', marks: null }, { id: 'two', outcome: 'scored', marks: '9' }] as AssessmentResult[];
test('marks import reconciles exact result IDs and keeps zero and non-scored outcomes', () => {
  assert.deepEqual(readAssessmentMarksCsv('result_id,outcome,marks\none,unrecorded,0\ntwo,absent,', records, 10), [
    { result_id: 'one', outcome: 'scored', marks: '0' }, { result_id: 'two', outcome: 'absent', marks: '' },
  ]);
  assert.throws(() => readAssessmentMarksCsv('result_id,outcome,marks\none,scored,11',records,10), /0 to 10/);
  assert.throws(() => readAssessmentMarksCsv('result_id,outcome,marks\none,scored,1\none,scored,2',records,10), /repeated/);
  assert.throws(() => readAssessmentMarksCsv('result_id,outcome,marks\nother,scored,1',records,10), /unknown/);
  assert.throws(() => readAssessmentMarksCsv('result_id,outcome,marks\ntwo,scored,9',records,10), /No new/);
});
