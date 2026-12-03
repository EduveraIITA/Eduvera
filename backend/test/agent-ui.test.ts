import { describe, expect, it } from 'vitest';
import { projectAssistantAgUi } from '../src/agent/agent-events.js';

describe('Assistant AG-UI conversation events', () => {
  const run={threadId:'thread-1',runId:'run-1',progress:'Working',answer:'Find the building.',
    evidence:[{id:'licensed-report',chart:{points:[]},title:'Private title',href:'/hidden',tool_arguments:{student_id:'private'}},{id:'owner-source'}],
    actionId:'pending-action'};

  it('projects a running snapshot and a completed AG-UI response without route or private tool metadata', () => {
    const working=projectAssistantAgUi({...run,status:'running'});
    expect(working).toEqual({version:'1.0',events:[
      {type:'RUN_STARTED',threadId:'thread-1',runId:'run-1',protocolVersion:'1.0'},
      {type:'STATE_SNAPSHOT',snapshot:{status:'running',progress:'Working'}},
    ]});
    const completed=projectAssistantAgUi({...run,status:'completed'});
    expect(completed.events.map(event=>event.type)).toEqual([
      'RUN_STARTED','STATE_SNAPSHOT','TEXT_MESSAGE_START','TEXT_MESSAGE_CONTENT','TEXT_MESSAGE_END',
      'CUSTOM','CUSTOM','RUN_FINISHED',
    ]);
    expect(completed.events.slice(5)).toEqual([
      {type:'CUSTOM',name:'thatcampus.ui-intent',value:{version:1,kind:'view_report',subjectId:'licensed-report'}},
      {type:'CUSTOM',name:'thatcampus.ui-intent',value:{version:1,kind:'view_source',subjectId:'owner-source'}},
      {type:'RUN_FINISHED',threadId:'thread-1',runId:'run-1',result:{status:'completed'}},
    ]);
    expect(JSON.stringify(completed)).not.toMatch(/\/hidden|student_id|Private title/u);
  });

  it('keeps pending approval distinct and ends failed runs without executable client controls', () => {
    const confirmation=projectAssistantAgUi({...run,status:'confirmation'});
    expect(confirmation.events).toContainEqual({type:'CUSTOM',name:'thatcampus.ui-intent',
      value:{version:1,kind:'review_action',subjectId:'pending-action'}});
    expect(confirmation.events.some(event=>event.type.startsWith('TOOL_CALL'))).toBe(false);
    expect(confirmation.events.at(-1)).toMatchObject({type:'RUN_FINISHED',result:{status:'confirmation'}});
    for(const status of ['failed','cancelled'] as const){
      const ended=projectAssistantAgUi({...run,status});
      expect(ended.events.at(-1)).toMatchObject(status==='failed'?{type:'RUN_ERROR'}:{type:'RUN_FINISHED',outcome:{type:'cancelled'}});
      expect(ended.events.some(event=>event.type==='CUSTOM'||event.type.startsWith('TOOL_CALL'))).toBe(false);
    }
  });
});
