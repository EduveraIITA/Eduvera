import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { commentInput } from '../academic-reports/academic-reports.service.js';
import { observed, reviewed } from './capability-contract.js';
import type { AgentScope, Capability, Portal } from './catalogue.js';
import { stableHash } from './stable-hash.js';

const ownPortals: Portal[] = ['student','teacher','principal'];
const id = z.uuid();
const revision = z.number().int().positive();
const date = z.iso.datetime({offset:true});
const label = z.string().max(200);
const amount = z.union([z.number().finite(),z.string().regex(/^-?\d+(?:\.\d+)?$/u).max(40)]).nullable();
const pageSize = 10;
const browse = z.strictObject({page:z.number().int().min(1).max(10000).optional(),search:z.string().trim().min(1).max(120).optional(),
  academic_year:z.string().trim().min(1).max(40).optional()});
const resultBrowse=browse.extend({id:id.optional(),publication_id:id.optional()}).refine(input=>Boolean(input.id)===Boolean(input.publication_id)&&
  (!input.id||!input.page&&!input.search&&!input.academic_year),'Choose an exact assessment and its publication or search your results.');
const reportBrowse=browse.extend({id:id.optional()}).refine(input=>!input.id||!input.page&&!input.search&&!input.academic_year,
  'Choose an exact report release or search published reports.');
const person=z.object({learner_id:id,person_id:id,student_id:id.nullable(),first_name:label,last_name:label});
const policy=z.object({name:label,version:revision,configuration:z.object({
  result_format:z.enum(['percentage','grade','gpa']),decimal_places:z.number().int().min(0).max(10),
})}).nullable();
const published=z.object({sequence:revision,published_at:date,term_name:label,academic_year:label,class_name:label.nullable(),result_policy:policy});
const resultRow=published.extend({
  id,publication_id:id,title:label,subject_name:label,cycle_name:label,assessment_kind:label,
  context_kind:z.enum(['class_term','learning_offering']),outcome:z.enum(['scored','absent','exempt','withheld','not_evaluated']),
  maximum_marks:amount,marks:amount,percentage:amount,grade:label,grade_points:amount,feedback:z.string().max(4000),
});
const reportSubject=z.object({id,subject_name:label,course_code:label.nullable(),outcome:z.enum(['complete','incomplete','exempt','withheld']),
  percentage:amount,grade:label,grade_points:amount,credits:amount,passed:z.boolean().nullable()});
const reportRow=published.extend({
  report_student_id:id,batch_id:id,scheme_name:label,class_section_id:id.nullable(),outcome:z.enum(['complete','incomplete','withheld']),
  overall_percentage:amount,overall_grade:label,gpa:amount,cgpa:amount,credit_total:amount,cumulative_credits:amount,
  gpa_unavailable_reason:label.nullable(),cgpa_unavailable_reason:label.nullable(),correction_reason:z.string().max(1000),
  class_teacher_comment:z.string().max(1000),principal_comment:z.string().max(1000),subjects:z.array(reportSubject),
});
const courseTarget=z.strictObject({id,learner_id:id});
const courseBrowse=courseTarget.partial({learner_id:true}).extend({page:browse.shape.page,search:browse.shape.search});
const courseBatch=z.object({id,school_id:id,revision,status:z.enum(['draft','reviewed','published','cancelled']),
  context_kind:z.literal('learning_offering'),class_section_id:z.null(),scheme_name:label,term_name:label,academic_year:label});
const remarkText=z.string().trim().max(1000).refine(value=>!value.includes('\0'));
const courseLearner=z.object({id,learner_id:id,person_id:id,school_id:id,student_id:id.nullable(),
  first_name:label,last_name:label,comment_revision:revision,class_teacher_comment:remarkText,principal_comment:remarkText});
const remarkArgs=courseTarget.extend({course_remark:remarkText.optional(),institution_remark:remarkText.optional()})
  .refine(args=>args.course_remark!==undefined||args.institution_remark!==undefined,'Provide the exact remark to save. Use an empty remark only when explicitly clearing it.');
const remarkReview=courseTarget.extend({
  report_row_id:id,expected_revision:revision,expected_batch_revision:revision,basis_id:id,
  body:z.strictObject({learner:label,report:label,course_remark:remarkText,institution_remark:remarkText}),
});
const remarkReceipt=z.object({id,learner_id:id,comment_revision:revision,batch_revision:revision,
  class_teacher_comment:remarkText,principal_comment:remarkText});
const courseReader='read_course_report_learners';

function name(first:string,last:string) { return `${first} ${last}`.trim(); }
function ownPerson(raw:unknown,scope:AgentScope) {
  const learner=person.parse(raw);
  if (scope.portal==='parent'||learner.learner_id!==learner.person_id||scope.studentId&&learner.student_id!==scope.studentId) {
    throw new ForbiddenException('This published record is outside your own campus person scope.');
  }
  return {id:learner.person_id,name:name(learner.first_name,learner.last_name)};
}
function ownRequest(scope:AgentScope,domain:'assessments'|'academic-reports') {
  if (scope.portal==='parent') throw new ForbiddenException('Use the selected learner’s own authorized family view.');
  return {method:'GET' as const,path:`/schools/${scope.schoolId}/${domain}/mine/`};
}
function ownEvidence(kind:'results'|'reports',input:Record<string,unknown>,data:unknown) {
  const root=kind==='results'?'/areas/assessments/results':'/areas/reports/progress';
  const learner=z.object({learner:z.object({id})}).safeParse(data);
  if (!learner.success) return root;
  const selected=kind==='results' ? {assessment_id:input.id,publication_id:input.publication_id} : {report_batch_id:input.id};
  const query=new URLSearchParams({scope:'mine',person_id:learner.data.learner.id});
  for(const [key,value] of Object.entries({...selected,result_year:input.academic_year,result_search:input.search,result_page:input.page})) {
    if(typeof value==='string'||typeof value==='number') query.set(key,String(value));
  }
  return `${root}?${query.toString()}`;
}
function includesSearch(needle:string|undefined,values:(string|null)[]) {
  const search=needle?.normalize('NFKC').toLocaleLowerCase('en-IN');
  return !search||values.some(value=>value?.normalize('NFKC').toLocaleLowerCase('en-IN').includes(search));
}
function pageOf<T>(items:T[],page=1) {
  return {items:items.slice((page-1)*pageSize,page*pageSize),page,total:items.length,has_more:page*pageSize<items.length};
}
function resultView(row:z.infer<typeof resultRow>,exact:boolean) {
  const format=row.result_policy?.configuration.result_format??'percentage',scored=row.outcome==='scored';
  return {id:row.id,title:row.title,publication_id:row.publication_id,published_at:row.published_at,sequence:row.sequence,
    assessment_kind:row.assessment_kind,context:row.class_name,context_kind:row.context_kind,academic_year:row.academic_year,term:row.term_name,
    subject:row.subject_name,cycle:row.cycle_name,outcome:row.outcome,format,result_policy:row.result_policy,
    ...(scored&&format==='percentage'?{marks:row.marks,maximum_marks:row.maximum_marks,percentage:row.percentage}:{}),
    ...(scored&&format!=='gpa'?{grade:row.grade}:{}),...(scored&&format==='gpa'?{grade_points:row.grade_points}:{}),
    ...(exact?{feedback:row.feedback}:{})};
}
function reportView(row:z.infer<typeof reportRow>,exact:boolean) {
  const format=row.result_policy?.configuration.result_format??'percentage',visible=row.outcome!=='withheld';
  const subjects=exact?row.subjects.slice(0,40).map(subject=>{
    const shown=visible&&subject.outcome!=='withheld';
    return {id:subject.id,name:subject.subject_name,course_code:subject.course_code,outcome:subject.outcome,
      ...(shown?{grade:subject.grade,credits:subject.credits,passed:subject.passed}:{}),
      ...(shown&&format==='percentage'?{percentage:subject.percentage}:{}),
      ...(shown&&format==='gpa'?{grade_points:subject.grade_points}:{})};
  }):undefined;
  return {id:row.batch_id,title:row.scheme_name,published_at:row.published_at,sequence:row.sequence,academic_year:row.academic_year,
    term:row.term_name,context:row.class_name,outcome:row.outcome,format,result_policy:row.result_policy,subject_count:row.subjects.length,
    ...(visible&&format==='percentage'?{overall_percentage:row.overall_percentage}:{}),...(visible&&format!=='gpa'?{overall_grade:row.overall_grade}:{}),
    ...(visible&&format==='gpa'?{gpa:row.gpa,cgpa:row.cgpa,credits:row.credit_total,cumulative_credits:row.cumulative_credits,
      gpa_unavailable_reason:row.gpa_unavailable_reason,cgpa_unavailable_reason:row.cgpa_unavailable_reason}:{}),
    ...(exact?{subjects,correction_reason:row.correction_reason,course_or_class_remark:row.class_teacher_comment,
      institution_remark:row.principal_comment,subjects_truncated:row.subjects.length>40}:{})};
}
function courseSource(raw:unknown,input:Record<string,unknown>,scope:AgentScope) {
  const target=courseBrowse.parse(input);
  const source=z.object({batch:courseBatch,students:z.array(courseLearner)}).parse(raw);
  if (scope.portal!=='principal'||source.batch.id!==target.id||source.batch.school_id!==scope.schoolId||
      source.students.some(row=>row.school_id!==scope.schoolId||row.learner_id!==row.person_id)) {
    throw new ForbiddenException('This course release is unavailable in the current campus.');
  }
  const batch={id:source.batch.id,title:source.batch.scheme_name,revision:source.batch.revision,
    status:source.batch.status,term:source.batch.term_name,academic_year:source.batch.academic_year};
  const learners=source.students.map(row=>({id:row.learner_id,name:name(row.first_name,row.last_name),report_row_id:row.id,
    comment_revision:row.comment_revision,course_remark:row.class_teacher_comment,institution_remark:row.principal_comment}));
  if (new Set(learners.map(row=>row.id)).size!==learners.length) throw new ConflictException('The course learner is ambiguous.');
  if (target.learner_id) {
    if (target.search||target.page) throw new BadRequestException('Choose a single learner or search this release.');
    const learner=learners.find(row=>row.id===target.learner_id);
    if (!learner) throw new NotFoundException('The selected learner is unavailable in this release.');
    return {batch,learner};
  }
  const listed=learners.filter(row=>includesSearch(target.search,[row.name])).map(row=>({id:row.id,name:row.name}));
  return {batch,learners:pageOf(listed,target.page)};
}
const sameEvidence=(saved:unknown,current:unknown)=>stableHash(saved)===stableHash(current);
const managedScreen=(input:{id:string})=>`/areas/reports/remarks?batch=${input.id}`;

export const resultsReportsParityCapabilities:Capability[]=[
  {
    name:'read_my_campus_assessment_results',title:'My published assessment results across classes and courses',domain:'assessments',
    portals:ownPortals,kind:'read',schema:resultBrowse,observationSafety:'verified_read',
    description:'Read published results for your own current campus person, including enrolled course offerings without a student profile. Search by subject, course, year or assessment. For exact feedback use both the assessment ID and publication ID returned by this read. Use the child-specific family tools for dependants.',
    contract:observed('Reads only the signed-in person’s authorized results in the published format.'),
    request:(_,scope)=>ownRequest(scope,'assessments'),
    sourceProjection(raw,input,scope) {
      const target=resultBrowse.parse(input),source=z.object({learner:z.unknown(),results:z.array(resultRow)}).parse(raw);
      const learner=ownPerson(source.learner,scope);
      if (target.id) {
        const row=source.results.find(item=>item.id===target.id&&item.publication_id===target.publication_id);
        if (!row) throw new NotFoundException('This exact published assessment result is unavailable.');
        return {learner,result:resultView(row,true)};
      }
      const results=source.results.filter(row=>(!target.academic_year||row.academic_year===target.academic_year)&&
        includesSearch(target.search,[row.title,row.subject_name,row.class_name,row.cycle_name,row.term_name,row.academic_year]));
      return {learner,results:pageOf(results.map(row=>resultView(row,false)),target.page)};
    },
    historySourceMatches:sameEvidence,
    screen:(input,_scope,data)=>ownEvidence('results',input,data),
  },
  {
    name:'read_my_campus_progress_reports',title:'My published course and class progress reports',domain:'reports',
    portals:ownPortals,kind:'read',schema:reportBrowse,observationSafety:'verified_read',
    description:'Read published reports for your own current campus person. Search by report, course, term or academic year. Use the exact release from the list to see its subjects, remarks and configured percentage, grade or GPA. Use the family reports tools for a dependant.',
    contract:observed('Reads only the signed-in person’s published report releases in the configured grading format.'),
    request:(_,scope)=>ownRequest(scope,'academic-reports'),
    sourceProjection(raw,input,scope) {
      const target=reportBrowse.parse(input),source=z.object({learner:z.unknown(),reports:z.array(reportRow)}).parse(raw);
      const learner=ownPerson(source.learner,scope);
      if(target.id) {
        const row=source.reports.find(item=>item.batch_id===target.id);
        if (!row) throw new NotFoundException('This exact published report release is unavailable.');
        return {learner,report:reportView(row,true)};
      }
      const reports=source.reports.filter(row=>(!target.academic_year||row.academic_year===target.academic_year)&&
        includesSearch(target.search,[row.scheme_name,row.class_name,row.term_name,row.academic_year,
          ...row.subjects.flatMap(subject=>[subject.subject_name,subject.course_code])]));
      return {learner,reports:pageOf(reports.map(row=>reportView(row,false)),target.page)};
    },
    historySourceMatches:sameEvidence,
    screen:(input,_scope,data)=>ownEvidence('reports',input,data),
  },
  {
    name:courseReader,title:'Learners and remarks in an exact course report release',domain:'reports',portals:['principal'],
    kind:'read',schema:courseBrowse,observationSafety:'verified_read',
    description:'Use a course report batch from the authorized report workspace. List its learner names, or select one exact canonical learner to read their existing course and institution remarks. Does not expose other learners’ marks or remarks.',
    contract:observed('Checks existing campus reports authority and reads authorized report remark records.'),
    request:(input,scope)=>({method:'GET',path:`/schools/${scope.schoolId}/academic-reports/batches/${courseBrowse.parse(input).id}/`}),
    sourceProjection:courseSource,screen:managedScreen,
  },
  {
    name:'save_course_report_remarks',title:'Save reviewed remarks for one course report learner',domain:'reports',portals:['principal'],
    kind:'write',schema:remarkReview,toolSchema:remarkArgs,parseArguments:input=>remarkArgs.parse(input),
    description:'Prepare exact course and/or institution remark text for one learner on a draft course report. Ask which remark to change if unclear, and preserve the other field. Clear a remark only when the user explicitly asks. Review and publish are separate actions.',
    contract:reviewed('Saves the exact reviewed remarks on this learner’s draft course report.','Save course report remarks'),
    recordArguments:input=>{const target=remarkArgs.parse(input);return [target.id,target.learner_id];},
    prepare:{read:courseReader,input:args=>courseTarget.strip().parse(args),bind:(args,basis:ReturnType<typeof courseSource>)=>{
      const target=remarkArgs.parse(args),{batch,learner}=basis;
      if (!learner||batch.id!==target.id||learner.id!==target.learner_id||batch.status!=='draft') {
        throw new ConflictException('Remarks can only be saved for an exact learner in a draft course report.');
      }
      const course_remark=target.course_remark??learner.course_remark,institution_remark=target.institution_remark??learner.institution_remark;
      if (course_remark===learner.course_remark&&institution_remark===learner.institution_remark) {
        throw new BadRequestException('These remarks are already saved on the draft.');
      }
      return {id:batch.id,learner_id:learner.id,report_row_id:learner.report_row_id,expected_revision:learner.comment_revision,
        expected_batch_revision:batch.revision,body:{learner:learner.name,report:batch.title,course_remark,institution_remark}};
    }},
    request(input,scope,actionId) {
      const target=remarkReview.parse(input);
      return {method:'PUT',path:`/schools/${scope.schoolId}/academic-reports/batches/${target.id}/learners/${target.learner_id}/comments/`,
        body:commentInput.parse({expected_revision:target.expected_revision,expected_batch_revision:target.expected_batch_revision,
          idempotency_key:id.parse(actionId),class_teacher_comment:target.body.course_remark,principal_comment:target.body.institution_remark})};
    },
    receiptProjection(raw,input) {
      const target=remarkReview.parse(input),result=remarkReceipt.parse(raw);
      if (result.id!==target.report_row_id||result.learner_id!==target.learner_id||result.comment_revision!==target.expected_revision+1||
          result.batch_revision!==target.expected_batch_revision+1||result.class_teacher_comment!==target.body.course_remark||
          result.principal_comment!==target.body.institution_remark) throw new ConflictException('The app did not confirm those exact remarks.');
      return {id:result.id,learner_id:result.learner_id,comment_revision:result.comment_revision,batch_revision:result.batch_revision};
    },
    screen:managedScreen,
  },
];
