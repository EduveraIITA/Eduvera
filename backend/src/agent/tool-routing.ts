// Intent vocabulary routes to small, coherent tool sets. Whole tokens avoid
// accidental matches such as "his" -> "history" or "mark present" -> marks.
const topics: Record<string,string[]> = {
  attendance: ['attendance','attendence','attendees','attended','present','presence','absent','absence','late','register','registers','half_day'],
  assessments: ['assessment','assessments','marks','grades','score','scores','results','exam','exams'],
  records: ['student','students','learner','learners','admission','enrollment','enrolment','people','person','directory'],
  timetable: ['timetable','schedule','lesson','lessons','period','periods','calendar'],
  messages: ['message','messages','conversation','conversations','chat','send','reply','text','updates','notice','notices','announcement','announcements'],
  notifications: ['notification','notifications','alert','alerts'],
  diary: ['homework','assignment','assignments','diary'],
  fees: ['fee','fees','invoice','invoices','payment','payments','paid','dues','instalment','instalments','installment','installments'],
  work: ['queue','inbox','tasks'],
  reports: ['report','reports','reportcard','reportcards'],
  transport: ['transport','bus','ride','rides','journey','journeys','pickup','dropoff'],
  leave: ['leave','leave_request'], staff: ['staff','teacher','teachers','cover','responsibility'],
  facilities: ['repair','repairs','maintenance','broken','leak','leaking'],
  dining: ['dining','cafeteria','canteen','menu','menus','meal','meals','lunch','breakfast','dinner'],
  resources: ['resources','borrow','borrowing','borrowed','loan','loans','overdue','equipment'],
  accommodation: ['accommodation','accommodations','hostel','housing','residence','residential'],
  events: ['event','events','activity','activities','rsvp','excursion'],
  visits: ['visit','visits','arrangement','arrangements'],
  insights: ['insights','analytics','trend','trends','average','averages','compare','comparison','decline','declines','ageing','deadlines','coverage','performance'],
  virtual_campus: ['layout','map','floorplan','floorplans','interior','interiors'],
  overview: ['overview','summary','dashboard'],
};
const stop = new Set('the and for can what how today please show with record check read get first current this that now need want only all you about his her their him them it mark date'.split(' '));
export const routingWords = (value: string) => value.toLowerCase().replace(/report cards?/g,'reportcard').split(/[^a-z_]+/).filter(word => word.length>2 && !stop.has(word));
function topicDomains(query: string): string[] {
  const words = routingWords(query);
  return Object.entries(topics).filter(([,terms]) => words.some(word => terms.includes(word))).map(([domain]) => domain);
}
export function intentDomains(query: string): string[] {
  const result = topicDomains(query);
  // A person-only lookup such as "Check about Aarav Sharma" needs a search tool.
  if (!result.length && /\b(check|about|find|who|lookup|look up)\b/i.test(query)) result.push('records');
  return result;
}

/** Retrieval hint only, never action authority. The model interprets the full
 * conversation. Any domain-less follow-up retains the latest user topic, without
 * a list of magic continuation phrases or forcing a guessed write operation. */
export function conversationRoutingQuery(question:string,previousUserQuestions:readonly string[]):string {
  if(topicDomains(question).length)return question;
  const prior=[...previousUserQuestions].reverse().find(item=>intentDomains(item).length>0);
  return prior?`${prior}\n${question}`:question;
}
export const domainStarters: Record<string,string[]> = {
  virtual_campus:['virtual_campus_layout','campus_workspace_capacity','create_campus_workspace'],
  insights:['principal_analytics','principal_review','insights','school_insights','find_students'],
  attendance: ['scheduled_activities','activity_attendees','student_attendance','record_student_attendance','my_attendance','subject_attendance','find_attendance_registers','class_registers','attendance_register','record_attendance','read_initial_activity_roster','record_initial_activity_marks'],
  records: ['find_students','find_enrolled_learners','read_learner_enrollment','search_campus_people','read_campus_person','search_campus_groups','enrollment_options','school_records'],
  assessments: ['assessments','my_results','read_my_campus_assessment_results','assessment_details','save_marks'],
  messages: ['conversations','conversation_messages','school_updates','update_details','message_recipients','send_message','create_conversation','update_audiences'],
  notifications: ['notifications','read_notification'],
  fees: ['student_fees','fee_workspace','fee_students','find_fee_instalment_reviews','read_invoice_instalments','request_fee_instalments','record_payment','report_fee_payment'],
  facilities: ['report_repair','find_facilities_repairs','facilities_repair_progress'],
  diary: ['workspace_learning_assignments', 'read_assignment_authoring', 'save_assignment_draft', 'submit_assignment', 'workspace_family_diary'],
  dining: ['dining_menus','find_dining_services','dining_service_sessions','publish_dining_menu','dining_weekly_plans'],
  resources: ['my_resource_borrowing','find_managed_resource_loans'],
  accommodation: ['my_accommodation_stays', 'accommodation_stay', 'respond_to_accommodation_offer','find_accommodation_rooms'],
  visits: ['list_campus_visit_plans', 'read_campus_visit_plan'],
  work: ['my_work_queue'],
  reports: ['report_cards','report_release','my_report_cards','read_my_campus_progress_reports','read_course_report_learners','review_report_cards','publish_report_cards','cancel_report_cards'],
  timetable: ['scheduled_activities','my_timetable','teacher_day_plan','day_plan_options','day_plan_details','scheduled_teaching_sessions'],
};
