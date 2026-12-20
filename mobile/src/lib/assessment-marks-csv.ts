import { parsePeopleDelimited } from '../../../packages/contracts/src/peopleBulkImport';
import type { AssessmentResult } from '../../../packages/contracts/src/assessments';

export type ImportedAssessmentMark = { result_id: string; outcome: string; marks: string };
export function readAssessmentMarksCsv(text: string, results: AssessmentResult[], maximum: number): ImportedAssessmentMark[] {
  const table = parsePeopleDelimited(text, ',', 'marks', 500).map(row => row.map(value => String(value).trim())).filter(row => row.some(Boolean));
  const header = table.shift()?.map(value => value.toLowerCase()) ?? [];
  const required = ['result_id','outcome','marks'];
  if (new Set(header).size !== header.length || required.some(key => !header.includes(key))) throw new Error('Use the exported marks CSV with result_id, outcome and marks columns.');
  const known = new Map(results.map(row => [row.id,row]));
  const seen = new Set<string>();
  const marks: ImportedAssessmentMark[] = [];
  for (const [index,row] of table.entries()) {
    const line = index + 2;
    if (row.length !== header.length) throw new Error(`Row ${line} has the wrong number of columns.`);
    const id = row[header.indexOf('result_id')]!, record = known.get(id);
    if (!record || seen.has(id)) throw new Error(`Row ${line}: result ID is unknown or repeated.`);
    seen.add(id);
    const rawOutcome = row[header.indexOf('outcome')]!.toLowerCase(), rawMarks = row[header.indexOf('marks')]!;
    const outcome = (!rawOutcome || rawOutcome === 'unrecorded') && rawMarks ? 'scored' : rawOutcome;
    if ((!outcome || outcome === 'unrecorded') && !rawMarks) continue;
    if (!['scored','absent','exempt','withheld','not_evaluated'].includes(outcome)) throw new Error(`Row ${line}: choose a valid result outcome.`);
    if (outcome === 'scored') {
      if (!/^\d+(?:\.\d{1,2})?$/.test(rawMarks) || !Number.isFinite(Number(rawMarks)) || Number(rawMarks)>maximum)
        throw new Error(`Row ${line}: enter marks from 0 to ${maximum}.`);
    } else if (rawMarks) throw new Error(`Row ${line}: only scored outcomes may have marks.`);
    const value = outcome === 'scored' ? String(Number(rawMarks)) : '';
    if (record.outcome === outcome && (outcome !== 'scored' || Number(record.marks) === Number(value))) continue;
    marks.push({result_id:id,outcome,marks:value});
  }
  if (!marks.length) throw new Error('No new or changed marks were found in this file.');
  return marks;
}
