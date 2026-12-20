import { useState } from 'react';
import { View } from 'react-native';
import type { AssessmentDetail } from '../../../packages/contracts/src/assessments';
import { captureApiContext, downloadCampusFile } from '../lib/api';
import { pickPrivateFile, readPrivateFile, removePrivateFile } from '../lib/private-file';
import { readAssessmentMarksCsv, type ImportedAssessmentMark } from '../lib/assessment-marks-csv';
import { Button, Field, Notice } from '../ui/components';
import { ControlButton, Disclosure } from '../ui/DomainControls';

export function AssessmentMarksCsv({schoolId,detail,canMark,disabled,onImport}: {
  schoolId:string;detail:AssessmentDetail;canMark:boolean;disabled:boolean;
  onImport(marks:ImportedAssessmentMark[],reason:string):void;
}) {
  const [busy,setBusy] = useState(false), [error,setError] = useState(''), [rows,setRows] = useState<ImportedAssessmentMark[]>([]), [reason,setReason] = useState('');
  const needsReason = rows.some(row => detail.results.find(result => result.id === row.result_id)?.outcome !== 'unrecorded');
  async function exportFile() {
    setBusy(true);setError('');
    try {
      const context=captureApiContext();
      await downloadCampusFile(`/api/v1/schools/${encodeURIComponent(schoolId)}/assessments/${encodeURIComponent(detail.assessment.id)}/results.csv`,
        `assessment-marks-${detail.assessment.id}.csv`);
      context.assertCurrent();
    } catch(cause){setError(cause instanceof Error?cause.message:'The marks file could not be downloaded.');}
    finally{setBusy(false);}
  }
  async function importFile() {
    setBusy(true);setError('');setRows([]);
    try {
      const context=captureApiContext(),file=await pickPrivateFile(['text/csv','text/plain','application/vnd.ms-excel'],1024*1024);
      if(!file)return;
      try{
        context.assertCurrent();
        if(!/\.csv$/i.test(file.name))throw new Error('Choose a UTF-8 CSV file.');
        const {bytes}=await readPrivateFile(file.uri,1024*1024);
        context.assertCurrent();
        setRows(readAssessmentMarksCsv(new TextDecoder('utf-8',{fatal:true}).decode(bytes),detail.results,Number(detail.assessment.maximum_marks)));
      }finally{await removePrivateFile(file.uri).catch(()=>{});}
    }catch(cause){setError(cause instanceof Error?cause.message:'The marks file could not be read.');}
    finally{setBusy(false);}
  }
  return <Disclosure title="Marks spreadsheet">
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>
      <ControlButton title="Export marks CSV" disabled={disabled||busy} onPress={()=>void exportFile()} />
      {canMark?<ControlButton title="Import marks CSV" disabled={disabled||busy} onPress={()=>void importFile()} />:null}
    </View>
    {canMark?<Notice message="Export the exact roster, fill the marks and import up to 500 changed entries. Review the marks before saving the register." />:null}
    {rows.length?<>
      <Notice message={`${rows.length} validated result changes. Apply them to the editable register before saving.`} />
      {needsReason?<Field label="Reason for corrections" placeholder="e.g. Verified marking sheet" value={reason} onChangeText={setReason} maxLength={500} editable={!disabled}/>:null}
      <Button title="Apply to register" disabled={disabled||needsReason&&reason.trim().length<3} onPress={()=>{onImport(rows,reason.trim());setRows([]);setReason('');}} />
      <ControlButton title="Discard import" disabled={busy} onPress={()=>{setRows([]);setReason('');}} />
    </>:null}
    {error?<Notice tone="danger" message={error}/>:null}
  </Disclosure>;
}
