import { describe, expect, it } from 'vitest';
import {
  ASSISTANT_INPUT_REQUEST_HEADER, completeAssistantInput, parseAssistantInputRequest, parseAssistantInputSubmission,
  prepareAssistantInput, resolveAssistantInputDefinition, type AssistantInputRequest,
} from '../src/agent/assistant-input-definitions.js';
import { availableCapabilities, type AgentScope } from '../src/agent/catalogue.js';

const principal: AgentScope = {
  userId:'5b4151d2-4fef-4c57-8ccd-8107a7657b16',
  schoolId:'84a8a8ae-ca0d-4fc2-88ad-8811f73b6d3e',
  portal:'principal', studentId:null, permissions:[], timezone:'Asia/Kolkata', proFeaturesEnabled:true,
};

function definition(name: string, scope = principal) {
  const capability = availableCapabilities(principal).find(item => item.name === name);
  return capability && resolveAssistantInputDefinition(capability, scope);
}

function form(name: string, known: unknown) {
  const owner = definition(name)!;
  const prepared = prepareAssistantInput(owner, known)!;
  const request: AssistantInputRequest = {
    version:'2', thread_id:'bfbd2b1f-ac74-4033-a56c-8a1600c73d28', run_id:'9455fa79-3719-4b09-8f1d-93683f5c7398',
    input_id:'dd787163-153d-479c-a93c-f5b93daf9663',
    title:owner.title, purpose:owner.purpose, fields:prepared.fields,
    definition:{ capability:name, schema_id:owner.id, schema_revision:owner.revision },
    expires_at:'2040-06-03T12:18:43.000Z',
  };
  return {
    owner, prepared, request,
    submit: (values: unknown) => ({ version:'2', input_id:request.input_id, request_id:'327ce5fa-ff87-44d0-bbca-62361643d2ae', values }),
  };
}

describe('Assistant conversation input definitions', () => {
  it('resolves only the currently scoped owner and registers verified reads and reviewed writes', () => {
    const teacher = { ...principal, portal:'teacher' as const };
    expect(definition('publish_campus_date', teacher)).toBeUndefined();
    expect(definition('publish_campus_date', { ...teacher, permissions:['calendar.manage'] })?.purpose).toBe('task_details');
    expect(definition('report_repair', { ...principal, proFeaturesEnabled:false })).toBeUndefined();
    expect(definition('published_campus_dates', teacher)?.purpose).toBe('read_parameters');
    expect(definition('complete_homework')).toBeUndefined();
    expect(definition('facilities_report_route')).toBeUndefined();
    const published = definition('published_campus_dates')!;
    expect(resolveAssistantInputDefinition({ ...published.capability }, principal)).toBeUndefined();
    const family = { ...principal, portal:'student' as const, studentId:principal.userId };
    expect(definition('publish_campus_date', family)).toBeUndefined();
    expect(definition('published_campus_dates', family)?.purpose).toBe('read_parameters');
  });

  it('uses the Calendar publication owner for optional fields and ordinary defaults', () => {
    const known = { title:'  Campus exhibition  ' };
    const { owner, prepared, request, submit } = form('publish_campus_date', known);
    expect(prepared.fields.map(field => field.id)).toEqual(['starts_on', 'ends_on', 'description', 'category_label']);
    const date = '2040-06-03';
    const values = { starts_on:date };
    const completed = completeAssistantInput(owner, request, known, submit(values));
    expect(completed?.arguments).toEqual({ ...known, ...values });
    expect(owner.capability.parseArguments?.(completed?.arguments)).toEqual({
      body:{ title:'Campus exhibition', starts_on:date, ends_on:date, description:'', category_label:'Campus date' },
    });
    const details = { ...values, description:'Light and texture\nExhibitions', category_label:'Exhibition' };
    expect(completeAssistantInput(owner, request, known, submit(details))?.arguments).toEqual({ ...known, ...details });
    expect(completeAssistantInput(owner, request, known, submit({ ...values, title:'Different title' }))).toBeUndefined();
    expect(completeAssistantInput(owner, request, known, submit({ starts_on:'2201-01-01' }))).toBeUndefined();
    expect(completeAssistantInput(owner, request, known, submit({ ...values, ends_on:'2040-06-02' }))).toBeUndefined();
  });

  it('keeps exact repair text and rejects unauthorized fields, incomplete requests and tampered definitions', () => {
    const known = { location_note:'  North corridor  ' };
    const { owner, request, submit } = form('report_repair', known);
    const values = { problem:'  Light is not working\nNeeds a check.  ' };
    expect(completeAssistantInput(owner, request, known, submit(values))?.arguments).toEqual({ ...known, ...values });
    expect(prepareAssistantInput(owner, { ...known, urgent:true })).toBeUndefined();
    expect(prepareAssistantInput(owner, { ...known, expected_intake_revision:1 })).toBeUndefined();
    expect(prepareAssistantInput(owner, { ...known, ...values })).toBeUndefined();
    expect(prepareAssistantInput(owner, JSON.parse('{"__proto__":{"location_note":"Unowned"}}'))).toBeUndefined();
    expect(completeAssistantInput(owner, request, known, submit({ problem:'  ' }))).toBeUndefined();
    expect(completeAssistantInput(owner, { ...request, definition:{ ...request.definition, schema_revision:2 } }, known, submit(values))).toBeUndefined();
    expect(completeAssistantInput(owner, { ...request, purpose:'read_parameters' }, known, submit(values))).toBeUndefined();
    expect(completeAssistantInput(owner, { ...request, fields:[] }, known, submit(values))).toBeUndefined();
  });

  it('retains the exact Calendar read filter and uses the current month endpoint parameters', () => {
    const known = { page:2 };
    const { owner, request, prepared, submit } = form('published_campus_dates', known);
    expect(prepared.fields.map(field => field.id)).toEqual(['date']);
    const completed = completeAssistantInput(owner, request, known, submit({ date:'2040-02-29' }));
    expect(owner.capability.request?.(completed?.arguments, principal)).toEqual({
      method:'GET', path:`/schools/${principal.schoolId}/campus-dates`, query:{ from:'2040-02-01', until:'2040-02-29', page:2 },
    });
    expect(prepareAssistantInput(owner, { page:'2' })).toBeUndefined();
    expect(prepareAssistantInput(owner, { page:100001 })).toBeUndefined();
    expect(completeAssistantInput(owner, request, known, submit({ date:'2041-02-29' }))).toBeUndefined();
  });

  it('matches the portable request and submission decoding for exact content and invalid shapes', async () => {
    const portable: {
      ASSISTANT_INPUT_REQUEST_HEADER: string;
      parseAssistantInputRequest: typeof parseAssistantInputRequest;
      parseAssistantInputSubmission: typeof parseAssistantInputSubmission;
    } = await import(new URL('../../packages/contracts/src/assistant-input-request.ts', import.meta.url).href);
    expect(portable.ASSISTANT_INPUT_REQUEST_HEADER).toBe(ASSISTANT_INPUT_REQUEST_HEADER);
    const { request, submit } = form('report_repair', {});
    for (const candidate of [
      request, { ...request, version:'2' }, { ...request, approval:'confirm' },
      { ...request, expires_at:'2040-02-30T01:30:45Z' },
      { ...request, fields:[...request.fields, request.fields[0]] },
      { ...request, fields:[{ ...request.fields[0], id:'constructor' }] },
      { ...request, fields:[{ ...request.fields[0], initial_value:'Guess' }] },
    ]) expect(parseAssistantInputRequest(candidate)).toEqual(portable.parseAssistantInputRequest(candidate));
    for (const values of [
      { location_note:'North hall', problem:'  Lights are out\nSecond floor.  ' },
      { location_note:'North hall', problem:'\u0000broken' },
      { location_note:'North hall', problem:'Broken', confirmation:'yes' },
      JSON.parse('{"location_note":"North hall","problem":"Broken","__proto__":{}}'),
    ]) {
      const candidate = submit(values);
      expect(parseAssistantInputSubmission(request, candidate)).toEqual(portable.parseAssistantInputSubmission(request, candidate));
    }
  });
});
