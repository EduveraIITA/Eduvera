import assert from 'node:assert/strict';
import test from 'node:test';
import { assessmentContextLabel, assessmentResultsSummary, assessmentTimeRange } from '../src/lib/assessment-presentation';

test('assessment context avoids duplicate course and subject but preserves distinct labels',()=>{
 assert.equal(assessmentContextLabel('Distributed Data Systems','Distributed Data Systems','Semester I'), 'Distributed Data Systems · Semester I');
 assert.equal(assessmentContextLabel('Physics A','Physics','Term I'), 'Physics A · Physics · Term I');
 assert.equal(assessmentContextLabel('Physics','  physics  ','Term I'), 'Physics · Term I');
});
test('exam time range retains campus date and time zone, including a fall-back transition',()=>{
 const same=assessmentTimeRange('2026-12-16T09:00:00Z','2026-12-16T10:00:00Z','UTC');
 assert.equal((same.match(/16 Dec 2026/g)??[]).length,1);assert.match(same,/UTC/);
 const cross=assessmentTimeRange('2026-12-16T23:00:00Z','2026-12-17T01:00:00Z','UTC');assert.match(cross,/16 Dec 2026/);assert.match(cross,/17 Dec 2026/);
 const offset=assessmentTimeRange('2026-11-01T05:30:00Z','2026-11-01T06:30:00Z','America/New_York');assert.match(offset,/GMT-4/);assert.match(offset,/GMT-5/);
 const fractional=assessmentTimeRange('2026-12-16T09:00:04.125Z','2026-12-16T10:00:00Z','UTC');assert.match(fractional,/04[.,]125/);
 const india=assessmentTimeRange('2026-12-16T23:00:00Z','2026-12-17T01:00:00Z','Asia/Kolkata');assert.match(india,/17 Dec 2026/);assert.doesNotMatch(india,/16 Dec 2026/);
});
test('empty pre-marking is distinct from an actual zero and a populated result register',()=>{
 assert.equal(assessmentResultsSummary('draft',[],'none'),'Marking has not opened.');
 assert.equal(assessmentResultsSummary('scheduled',[],'optional'),'Marking has not opened.');
 assert.equal(assessmentResultsSummary('marking',[],'none'),'No results recorded · Evidence not collected');
 assert.equal(assessmentResultsSummary('marking',[{outcome:'unrecorded'}],'required'),'0 of 1 recorded · Evidence required');
 assert.equal(assessmentResultsSummary('marking',[{outcome:'scored'},{outcome:'unrecorded'}],'none'),'1 of 2 recorded · Evidence not collected');
 assert.equal(assessmentResultsSummary('published',[{outcome:'scored'}],'none'),'1 of 1 recorded · Evidence not collected');
});

test('exam ranges honor approved regional date and time formatting',()=>{
 const args=['2026-12-16T13:00:00Z','2026-12-16T14:00:00Z','UTC'] as const;
 assert.match(assessmentTimeRange(...args,'en-GB'),/16 Dec 2026.*13:00.*14:00/);
 assert.match(assessmentTimeRange(...args,'en-US'),/Dec 16, 2026.*1:00\s?PM.*2:00\s?PM/);
 const repeat=assessmentTimeRange('2026-11-01T05:30:00Z','2026-11-01T06:30:00Z','America/New_York','en-GB');
 assert.match(repeat,/GMT-4/);assert.match(repeat,/GMT-5/);
});
