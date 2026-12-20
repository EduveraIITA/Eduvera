import { z } from "zod";
import { gradedPolicySnapshotSchema, roundGradeValue } from "./grading-policy.js";
import type { TabularReport } from "../common/tabular-report.js";

const reportProjection = z.object({
  outcome: z.string(), scheme_name: z.string(), term_name: z.string(), academic_year: z.string(),
  class_name: z.string().nullish(), sequence: z.number(), published_at: z.coerce.date(),
  correction_reason: z.string().nullish(), class_teacher_comment: z.string().nullish(), principal_comment: z.string().nullish(),
  overall_percentage: z.string().nullable(), overall_grade: z.string(), gpa: z.string().nullish(), cgpa: z.string().nullish(), cumulative_credits: z.string().nullish(), credit_total: z.string().nullish(),
  result_policy: gradedPolicySnapshotSchema.nullish(),
  subjects: z.array(z.object({ subject_name: z.string(), course_code: z.string().nullish(), outcome: z.string(),
    percentage: z.string().nullable(), grade: z.string(), credits: z.string().nullish(), grade_points: z.string().nullish() })),
});
type Learner = { first_name:string; last_name:string; admission_number:string|null };

export function publishedReportSheet(learner:Learner, projection:unknown, schoolName:string, heading:string):TabularReport {
  const report = reportProjection.parse(projection);
  const withheld=report.outcome==="withheld";
  const policy = report.result_policy?.configuration;
  const number = (value: string | null | undefined) => value == null ? "—" : policy
    ? roundGradeValue(Number(value), policy.decimal_places).toFixed(policy.decimal_places)
    : value;
  const primary = policy?.result_format === "gpa"
    ? "SGPA: " + (report.gpa == null ? "—" : number(report.gpa) + " / " + policy.grade_point_scale)
    : policy?.result_format === "grade" ? "Grade: " + (report.overall_grade || "—")
    : "Overall: " + (report.overall_percentage == null ? report.overall_grade || "—" : number(report.overall_percentage) + "%");
  const cumulative = policy?.result_format === "gpa" && !withheld ? [report.cgpa == null ? "" : "CGPA: " + number(report.cgpa) + " / " + policy.grade_point_scale, report.credit_total == null ? "" : "Term credits: " + Number(report.credit_total), report.cumulative_credits == null ? "" : "Cumulative credits: " + Number(report.cumulative_credits)].filter(Boolean).join(" · ") : "";
  const context=[report.term_name,report.academic_year,report.class_name].filter(Boolean).join(" · ");
  const release=`Release ${report.sequence} · Published ${new Date(report.published_at).toISOString().slice(0,10)}`;
  const name=`${learner.first_name} ${learner.last_name}`.trim();
  return {
    title:`${heading} · ${report.scheme_name}`,
    subtitle:`${schoolName}\n${name}${learner.admission_number? ` · ID ${learner.admission_number}`:""}\n${context} · ${release}\n${withheld?"Result withheld": [primary,cumulative].filter(Boolean).join(" · ")}`,
    columns:[{label:"Subject or course",width:245},{label:"Outcome",width:110},{label:"Percentage",width:96},{label:"Grade",width:75},{label:"Credits",width:70},{label:"Grade points",width:100}],
    rows:report.subjects.map(subject=>{
      const hidden=withheld||subject.outcome==="withheld";
      return [`${subject.subject_name}${subject.course_code? ` (${subject.course_code})`:""}`,hidden?"Withheld":subject.outcome.replaceAll("_"," "),
        hidden?null:subject.percentage,hidden?null:subject.grade,hidden?null:subject.credits??null,hidden?null:subject.grade_points??null];
    }),
    note:[
      report.correction_reason?`Correction: ${report.correction_reason}`:"",
      report.class_teacher_comment?`Teacher remark: ${report.class_teacher_comment}`:"",
      report.principal_comment?`Institution remark: ${report.principal_comment}`:"",
      "Generated from the published academic record in ThatCampus.",
    ].filter(Boolean).join("\n"),
  };
}

export function historicalReportSheet(detail: { batch: Record<string, unknown>; subjects: Record<string, unknown>[] }, learner: Learner & Record<string, unknown>, schoolName:string, heading:string) {
  const batch=detail.batch;
  const report={...learner,result_policy:learner.result_policy??batch.result_policy,report_student_id:learner.id,batch_id:batch.id,sequence:batch.sequence,published_at:batch.published_at??"",
    correction_reason:batch.correction_reason,scheme_id:batch.scheme_id,scheme_name:batch.scheme_name,term_name:batch.term_name,
    academic_year:batch.academic_year,class_name:batch.class_name,
    subjects:detail.subjects.filter(subject=>subject.report_student_id===learner.id)};
  return publishedReportSheet(learner,report,schoolName,heading);
}
