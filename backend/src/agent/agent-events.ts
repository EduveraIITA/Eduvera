import type { PublicWebSource } from '../campus-scene-import/scene-import.floor-plan-discovery.js';

type RunStatus = 'running'|'completed'|'confirmation'|'failed'|'cancelled';
type UiIntentKind = 'view_source'|'view_report'|'review_action';
export type AssistantAgUiEvent =
  | {type:'RUN_STARTED';threadId:string;runId:string;protocolVersion:'1.0'}
  | {type:'STATE_SNAPSHOT';snapshot:{status:RunStatus;progress:string}}
  | {type:'TEXT_MESSAGE_START';messageId:string;role:'assistant'}
  | {type:'TEXT_MESSAGE_CONTENT';messageId:string;delta:string}
  | {type:'TEXT_MESSAGE_END';messageId:string}
  | {type:'CUSTOM';name:'thatcampus.ui-intent';value:{version:1;kind:UiIntentKind;subjectId:string}}
  | {type:'CUSTOM';name:'thatcampus.public-web-source';value:{version:1;source:PublicWebSource}}
  | {type:'RUN_FINISHED';threadId:string;runId:string;result?:{status:'completed'|'confirmation'};
    outcome?:{type:'cancelled'}}
  | {type:'RUN_ERROR';message:string;code:'assistant_failed'};

type AgUiProjection = {
  threadId:string; runId:string; status:RunStatus; progress:string; answer:string;
  evidence:readonly {id:string;chart?:unknown}[];
  actionId?:string; publicWebSources?:readonly PublicWebSource[];
};
export function projectAssistantAgUi({threadId,runId,status,progress,answer,evidence,actionId,publicWebSources}:AgUiProjection) {
  const ids={threadId,runId}, messageId=`${runId}:assistant`;
  const event=(kind:UiIntentKind,subjectId:string):AssistantAgUiEvent => ({type:'CUSTOM', name:'thatcampus.ui-intent', value:{version:1,kind,subjectId}});
  const events:AssistantAgUiEvent[]=[
    {type:'RUN_STARTED',...ids,protocolVersion:'1.0'},
    {type:'STATE_SNAPSHOT',snapshot:{status,progress}},
  ];
  if (status==='running') return {version:'1.0' as const,events};
  if (answer) events.push({type:'TEXT_MESSAGE_START',messageId,role:'assistant'},
    {type:'TEXT_MESSAGE_CONTENT',messageId,delta:answer},{type:'TEXT_MESSAGE_END',messageId});
  if (status==='failed') {
    events.push({type:'RUN_ERROR',message:'The Assistant request did not complete.',code:'assistant_failed'});
    return {version:'1.0' as const,events};
  }
  if (status==='cancelled') {
    events.push({type:'RUN_FINISHED',...ids,outcome:{type:'cancelled'}});
    return {version:'1.0' as const,events};
  }
  for (const source of evidence) events.push(event(source.chart?'view_report':'view_source',source.id));
  for (const source of publicWebSources??[]) events.push({type:'CUSTOM',name:'thatcampus.public-web-source',value:{version:1,source}});
  if (status==='confirmation' && actionId) events.push(event('review_action',actionId));
  events.push({type:'RUN_FINISHED',...ids,result:{status}});
  return {version:'1.0' as const,events};
}
