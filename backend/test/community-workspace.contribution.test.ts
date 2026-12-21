import "reflect-metadata";
import { describe, expect, it, vi } from "vitest";
import { CommunityWorkspaceContribution, campusDateWorkspaceRecord, eventWorkspaceRecord, noticeContext, noticeWork } from "../src/workspace/community-workspace.contribution.js";
import type { WorkspaceContributionContext } from "../src/workspace/workspace.contracts.js";
import type { NoticeWorkspaceSource } from "../src/notices/notices.service.js";
import type { CampusEventWorkspaceSource } from "../src/campus-events/campus-events.service.js";
import type { CampusDateDto } from "../src/campus-dates/campus-dates.contracts.js";

const context:WorkspaceContributionContext = {
  at:new Date("2026-12-28T06:00:00Z"), localDate:"2026-12-28", timeZone:"Asia/Kolkata",
  user:{id:"staff-id",username:"staff",email:"staff@example.test",first_name:"Staff",last_name:"Fixture",role:"staff",is_active:true,active_school_id:"school-id"},
  snapshot:{institution:{id:"school-id",name:"Fictional academy",timezone:"Asia/Kolkata"},
    membership_roles:["staff"],realm_id:"school-id",environment_namespace_id:"live:school-id",acting_agent_id:"agent-id",owner_agent_ids:["agent-id"],assignments:[],messages:[],relationships:[]},
};
const notice:NoticeWorkspaceSource = {
  kind:"response",notice_id:"notice-id",recipient_id:"receipt-id",recipient_role:"staff",student_id:null,student_name:null,
  title:"Updated workshop schedule",response_mode:"acknowledgement",priority:"normal",notice_revision:1,recipient_revision:2,
  due_at:"2026-12-28T07:30:00Z",published_at:"2026-12-28T05:00:00Z",cancelled_at:null,responded_at:null,status:"published",
};
const event:CampusEventWorkspaceSource = {
  event_id:"event-id",session_id:"session-id",event_title:"Research day",session_title:"Poster presentations",event_revision:1,
  viewer_role:"staff",student_id:null,student_name:null,participation:"staff",
  starts_at:"2026-12-28T05:00:00Z",ends_at:"2026-12-28T08:00:00Z",time_zone:"Asia/Kolkata",venue:"Lecture hall",
};
const date:CampusDateDto = {
  id:"date-id",school_id:"school-id",title:"Registration opens",description:"",category_label:"Registration",
  starts_on:"2027-01-02",ends_on:"2027-01-04",academic_term_id:null,provenance:null,state:"published",revision:1,cancellation_reason:null,updated_at:"2026-12-27T12:00:00Z",
};

describe("Community Workspace mapping",()=>{
  it("points response Work to the exact recipient, never treats opening as completion, and labels expiry accurately",()=>{
    expect(noticeWork(notice,context)).toMatchObject({title:notice.title,urgency:"due_soon",source:{domain:"notices",kind:"notice_recipient",id:"receipt-id",action:"respond",revision:2},
      href:"/areas/messages/updates/notice-id",status_label:"Acknowledgement needed"});
    expect(noticeWork({...notice,due_at:"2026-12-28T05:59:59Z"},context)).toBeNull();
    const guardian = noticeWork({...notice,recipient_role:"guardian",student_id:"student-id",student_name:"Sana"},context);
    expect(guardian).toMatchObject({subject_label:"Sana",href:"/areas/messages/updates/notice-id?scope=dependent&student_id=student-id"});
    expect(noticeWork({...notice,kind:"follow_up",recipient_id:null,overdue_responses:2},context)).toMatchObject({
      due_at:null,source:{kind:"notice",id:"notice-id",action:"follow_up"},detail:"2 responses overdue",
    });
  });
  it("separates unread information from committed completion and uses the cancellation instant",()=>{
    expect(noticeWork({...notice,kind:"information"},context)).toBeNull();
    expect(noticeContext({...notice,kind:"information"},context)).toMatchObject({status_label:"New announcement",source_label:"Announcements"});
    const cancelled = noticeContext({...notice,kind:"information",status:"cancelled",cancelled_at:"2026-12-28T05:45:00Z"},context);
    expect(cancelled?.status_label).toBe("Update cancelled");
    expect(cancelled?.time_label).toContain("11:15");
    expect(noticeContext({...notice,kind:"completed",responded_at:"2026-12-28T05:55:00Z"},context)).toMatchObject({status_label:"Acknowledged",starts_at:"2026-12-28T05:55:00.000Z"});
  });
  it("uses event session intervals and distinct invited status, never invents date-only instants",()=>{
    expect(eventWorkspaceRecord(event,context)).toMatchObject({status_label:"Now",href:"/areas/events/assigned/event-id",detail:"Poster presentations · Lecture hall"});
    expect(eventWorkspaceRecord({...event,viewer_role:"guardian",student_id:"student-id",student_name:"Sana",participation:"invited"},context)).toMatchObject({
      status_label:"Invited",href:"/areas/events/calendar/event-id?scope=dependent&student_id=student-id"});
    const record=campusDateWorkspaceRecord(date,context);
    expect(record).toMatchObject({status_label:"Upcoming",local_date:"2027-01-02",href:"/areas/calendar?date=2027-01-02&entry=milestones%3Adate-id"});
    expect(record.starts_at).toBeUndefined();
  });
  it("combines a current day and seven following civil days without duplicating unresolved work into Today and keeps response discovery after completion",async()=>{
    const notices = {workspaceSources:vi.fn().mockResolvedValue({direct_updates:true,items:[notice,{...notice,notice_id:"read-id",recipient_id:"read-receipt",kind:"completed",responded_at:"2026-12-28T05:55:00Z"}]})};
    const events = {workspaceTimeline:vi.fn().mockResolvedValue([event,{...event,event_id:"another-event",participation:"invited",starts_at:"2026-12-28T07:00:00Z"}])};
    const dates = {workspaceTimeline:vi.fn().mockResolvedValue([date])};
    const school = {calendarDays:vi.fn().mockResolvedValue([{id:"closure-id",label:"Winter break",date:"2026-12-28",is_instructional:false}])};
    const governance = {workspaceAcknowledgements:vi.fn().mockResolvedValue([{id:"policy-id",title:"Safety policy",revision:2,acknowledged_at:"2026-12-28T04:00:00Z"}])};
    const result = await new CommunityWorkspaceContribution(notices as never,events as never,dates as never,school as never,governance as never).load(context);
    expect(events.workspaceTimeline).toHaveBeenCalledWith(context.user,"school-id","2026-12-28","2027-01-04","Asia/Kolkata",undefined);
    expect(dates.workspaceTimeline).toHaveBeenCalledWith(context.user,"school-id","2026-12-28","2027-01-04");
    expect(result.coveredLegacyKinds).toEqual(["notice_response","notice_exception"]);
    expect(result.work.map(item=>item.id)).toEqual(["notice:receipt-id:response"]);
    expect(result.now.map(item=>item.id)).toEqual(["event:event-id:session-id","calendar-day:closure-id"]);
    expect(result.next.map(item=>item.id)).toEqual(["event:another-event:session-id","campus-date:date-id"]);
    expect(result.completed?.map(item=>item.id)).toEqual(["notice:read-receipt:completed","policy-acknowledged:policy-id"]);
    expect(result.surfaces).toMatchObject([{area:"messages",capability:"notices.received",surface:{href:"/areas/messages/updates"}}]);
  });
  it("retains independent current reads if one owning service is temporarily unavailable",async()=>{
    const notices = {workspaceSources:vi.fn().mockRejectedValue(new Error("Temporary read failure"))};
    const events = {workspaceTimeline:vi.fn().mockResolvedValue([event])};
    const dates = {workspaceTimeline:vi.fn().mockResolvedValue([date])};
    const school = {calendarDays:vi.fn().mockResolvedValue([])};
    const governance = {workspaceAcknowledgements:vi.fn().mockResolvedValue([])};
    const service = new CommunityWorkspaceContribution(notices as never,events as never,dates as never,school as never,governance as never);
    const result = await service.load(context);
    expect(result.limitations).toEqual(["Announcements could not be refreshed."]);
    expect(result.coveredLegacyKinds).toEqual([]);
    expect(result.now).toHaveLength(1);
    expect(result.next).toHaveLength(1);
    expect(result.work).toEqual([]);
    expect(result.surfaces).toBeUndefined();
    events.workspaceTimeline.mockClear();
    await service.load({...context,snapshot:{...context.snapshot,membership_roles:["member"]}});
    expect(events.workspaceTimeline).not.toHaveBeenCalled();
  });
});
