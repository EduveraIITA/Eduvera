import { z } from 'zod';
import type { AssistantNavigationResult, AssistantWorkspaceContext } from '../../../packages/contracts/src/assistant-navigation-contract.js';
export type { AssistantNavigationResult, AssistantWorkspaceContext } from '../../../packages/contracts/src/assistant-navigation-contract.js';

export const ASSISTANT_NAVIGATION_VERSION = '1';
export const ASSISTANT_NAVIGATION_HEADER = 'x-thatcampus-assistant-navigation';

const path = /^\/(?:today|work|areas|more|account\/security)(?:\/[a-zA-Z0-9_-]+)*$/u;
const screenKey = /^\/(?:today|work|areas|more|account\/security)(?:\/[a-z-]{2,28}){0,5}(?:\|[a-z_]+:[a-z_]+)?$/u;
const publicViewParts = new Set(
  'today work areas more account security assistant staff leave fee reviews in-out approvals calendar timetable schedule planning session attendance registers coordination records thresholds follow-ups evidence review people participants groups classes import messages conversations updates assignments diary learning offerings elective-changes care concerns resources facilities dining accommodation responsibilities coverage fees reports progress remarks assessments assigned manage results insights learning-review followups operations finance departure plan operate events campus-view campuses connections policies feedback verification governance notifications setup capabilities access invitations whole-campus organization institution academics campus history promotion operating-rules virtual-campus simulation details appearance preferences profile display mine visits ledger'.split(' '),
);
const viewVariants: Readonly<Record<string,string>> = {
  'view:upcoming':'Upcoming', 'view:history':'Today history', 'tab:requests':'Requests',
  'tab:tasks':'Tasks','tab:offers':'Offers','section:requests':'Requests','section:tasks':'Tasks','section:offers':'Offers',
  'view:eligibility':'Attendance eligibility','view:copilot':'Attendance analysis','section:message_reports':'Message reports',
  'record:student':'Student record','scope:class':'Class assignments','scope:offering':'Course assignments',
  'scope:person':'Learner assignments','view:month':'Monthly timetable','view:year':'Annual timetable',
  'surface:availability':'Service changes calendar','surface:assigned':'Campus dates','surface:manage':'Manage campus dates',
  'view:mine':'My resources','scope:institution':'Institution insights','scope:assigned':'My work insights',
  'context:work':'Staff responsibility detail',
};
const contextualTitles: Readonly<Record<string,string>> = {
  '/areas/in-out':'Gate and visits','/areas/in-out/operate':'Record movements','/areas/in-out/manage':'Manage entry points',
  '/areas/fees/account':'Fee account','/areas/fees/ledger':'Fee ledger','/areas/responsibilities/leave':'Staff leave',
  '/areas/responsibilities/mine':'My responsibilities','/more/account/details':'Personal details',
  '/more/account/assistant':'Assistant preferences','/more/account/campuses':'My campuses',
};

export function assistantScreenTitle(key:string):string|undefined {
  if(!screenKey.test(key) || key.startsWith('/areas/assistant'))return;
  const [pathname,variant]=key.split('|');
  const parts=pathname!.split('/').slice(1);
  if(!parts.every(part=>publicViewParts.has(part)))return;
  if(variant)return Object.hasOwn(viewVariants,variant)?viewVariants[variant]:undefined;
  if(Object.hasOwn(contextualTitles,pathname!))return contextualTitles[pathname!];
  const last=parts.at(-1)!;
  // Attendance register labels need the parent because "registers" is generic.
  const text=parts[1]==='attendance' && parts.length>=3 ? `attendance ${last}` : last;
  return text.charAt(0).toUpperCase()+text.slice(1).replaceAll('-',' ');
}

export function assistantNavigationHref(value:unknown):string|undefined {
  if(typeof value!=='string'||value.length>650||/[ #\\\p{Cc}]/u.test(value))return;
  const pathname=value.split('?',1)[0];
  if(!pathname||!path.test(pathname)||pathname.startsWith('/areas/assistant'))return;
  for(const [name,input] of new URLSearchParams(value.split('?')[1])) {
    if(!/^[a-z][a-z0-9_]{0,35}$/u.test(name)||input.length>96||/\p{Cc}/u.test(input))return;
  }
  return value;
}

const contextSchema=z.strictObject({version:z.literal(ASSISTANT_NAVIGATION_VERSION),
  screen_key:z.string().max(100).refine(value=>!!assistantScreenTitle(value)).optional()});
const destination=z.strictObject({key:z.string().regex(/^nav_[a-f0-9]{20}$/u),
  label:z.string().trim().min(1).max(160).regex(/^\P{Cc}+$/u),
  href:z.string().refine(value=>!!assistantNavigationHref(value))});
const navigationSchema=z.strictObject({
  version:z.literal(ASSISTANT_NAVIGATION_VERSION),run_id:z.uuid(),thread_id:z.uuid(),client_id:z.uuid(),
  mode:z.enum(['open','choices']),destinations:z.array(destination).min(1).max(5),
}).refine(value=> (value.mode==='choices'||value.destinations.length===1) &&
  new Set(value.destinations.map(item=>item.key)).size===value.destinations.length &&
  new Set(value.destinations.map(item=>item.href)).size===value.destinations.length);

export function parseAssistantWorkspaceContext(value:unknown):AssistantWorkspaceContext|undefined {
  const result=contextSchema.safeParse(value);
  if(result.success)return {version:result.data.version,...(result.data.screen_key?{screen_key:result.data.screen_key}:{})};
}

export function parseAssistantNavigation(value:unknown):AssistantNavigationResult|undefined {
  const result=navigationSchema.safeParse(value);
  if(result.success)return result.data;
}
