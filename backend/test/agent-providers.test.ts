import { afterEach,describe,expect,it,vi } from 'vitest';
import { AnthropicAgentModel,CompatibleAgentModel,GeminiAgentModel,OllamaAgentModel,OpenAIResponsesModel,createAgentModel,agentContextWindowTokens,agentSettings } from '../src/agent/providers.js';
import { ApiError, type GoogleGenAI, type GenerateContentResponse } from '@google/genai';
import { ModelFailure } from '../src/agent/model-errors.js';
import { campusSceneVertexSettings } from '../src/agent/vertex-auth.js';
import { workspaceUiInput, workspaceUiTool } from '../src/agent/workspace-ui-tools.js';
const sdkClient=(generate:ReturnType<typeof vi.fn>,count=vi.fn().mockResolvedValue({totalTokens:123}))=>({models:{generateContent:generate,countTokens:count}} as unknown as Pick<GoogleGenAI,'models'>);
const tool={name:'read_attendance',description:'Read attendance',parameters:{type:'object',properties:{},additionalProperties:false}};
const signal=new AbortController().signal;
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
describe('provider-independent tool protocols',()=>{
  it('uses Vertex OAuth, counts tokens and reserves allowance before generation',async()=>{
    vi.stubEnv('AGENT_PROVIDER','vertex');vi.stubEnv('AGENT_ENABLED_UNTIL',new Date(Date.now()+86400000).toISOString());
    const events:string[]=[];
    const generate=vi.fn().mockImplementation(()=>{events.push('generate');return Promise.resolve({candidates:[{finishReason:'STOP',content:{role:'model',parts:[{text:'Checked'}]}}]});});
    const count=vi.fn().mockImplementation(()=>{events.push('count');return Promise.resolve({totalTokens:123});});
    const budget=vi.fn(()=>{events.push('reserve');return Promise.resolve();});
    const provider=new GeminiAgentModel('gemini-3.1-flash-lite','https://aiplatform.googleapis.com/v1/projects/test-project/locations/global/publishers/google','','vertex',budget,sdkClient(generate,count));
    expect((await provider.complete([{role:'user',content:'Check attendance'}],[tool],signal)).text).toBe('Checked');
    expect(events).toEqual(['count','reserve','generate']);expect(budget).toHaveBeenCalledWith(123,2048);
    expect(generate.mock.calls[0]![0].config).toMatchObject({candidateCount:1,maxOutputTokens:2048,automaticFunctionCalling:{disable:true},toolConfig:{functionCallingConfig:{mode:'VALIDATED'}}});
  });
  it('uses an object declaration for workspace controls only on Vertex',async()=>{
    vi.stubEnv('AGENT_PROVIDER','vertex');vi.stubEnv('AGENT_ENABLED_UNTIL',new Date(Date.now()+86400000).toISOString());
    const generate=vi.fn().mockResolvedValue({candidates:[{finishReason:'STOP',content:{role:'model',parts:[{text:'Checked'}]}}]});
    const budget=vi.fn().mockResolvedValue(undefined);
    const vertex=new GeminiAgentModel('gemini-3.1-flash-lite','https://unused.test','','vertex',budget,sdkClient(generate));
    const gemini=new GeminiAgentModel('test','https://unused.test','key','gemini',undefined,sdkClient(generate));
    const request=[{role:'user' as const,content:'Open my timetable'}];
    await vertex.complete(request,[workspaceUiTool],signal);
    await gemini.complete(request,[workspaceUiTool],signal);
    const vertexSchema=generate.mock.calls[0]![0].config.tools[0].functionDeclarations[0].parametersJsonSchema;
    const geminiSchema=generate.mock.calls[1]![0].config.tools[0].functionDeclarations[0].parametersJsonSchema;
    expect(vertexSchema).toMatchObject({
      type:'object', required:['operation'], additionalProperties:false,
      properties:{operation:{enum:['search','open','inspect','act']}},
    });
    expect(vertexSchema).not.toHaveProperty('oneOf');
    expect(geminiSchema).toEqual(workspaceUiTool.parameters);
    expect(geminiSchema.oneOf).toHaveLength(4);
  });
  it('keeps required arguments and allowed fields specific to each workspace operation',()=>{
    const feature='timetable.schedule', observationRevision='b79675d8-dbdf-485d-a21b-dff6f855dd2e';
    const search={operation:'search',query:'timetable'};
    const open={operation:'open',feature,context:{date:'2027-02-12'}};
    const inspect={operation:'inspect',feature};
    const act={operation:'act',feature,observationRevision,controlId:'next-day'};
    for(const input of [search,open,inspect,act,{...act,value:false}])expect(workspaceUiInput.parse(input)).toEqual(input);
    for(const input of [
      {operation:'search'}, {...search,feature}, {operation:'open'}, {...open,context:{date:'tomorrow'}},
      {...open,href:'/areas/timetable/schedule'}, {...inspect,context:open.context},
      {...act,observationRevision:undefined}, {...act,controlId:undefined}, {...act,value:42},
    ])expect(workspaceUiInput.safeParse(input).success).toBe(false);
  });
  it('requires the single matched action tool at the provider boundary',async()=>{
    vi.stubEnv('AGENT_PROVIDER','vertex');vi.stubEnv('AGENT_ENABLED_UNTIL',new Date(Date.now()+86400000).toISOString());
    const generate=vi.fn().mockResolvedValue({candidates:[{finishReason:'STOP',content:{role:'model',parts:[{functionCall:{name:tool.name,args:{}}}]}}]});
    const provider=new GeminiAgentModel('gemini-3.1-flash-lite','https://aiplatform.googleapis.com/v1/projects/test-project/locations/global/publishers/google','','vertex',vi.fn().mockResolvedValue(undefined),sdkClient(generate));
    expect((await provider.complete([{role:'user',content:'Do it'}],[tool],signal,{required:[tool.name]})).calls[0]?.name).toBe(tool.name);
    expect(generate.mock.calls[0]![0].config.toolConfig.functionCallingConfig).toMatchObject({mode:'ANY',allowedFunctionNames:[tool.name]});
  });
  it('never generates when budget is exhausted or cloud access has expired',async()=>{
    vi.stubEnv('AGENT_PROVIDER','vertex');vi.stubEnv('AGENT_ENABLED_UNTIL',new Date(Date.now()+86400000).toISOString());
    const generate=vi.fn(),count=vi.fn().mockResolvedValue({totalTokens:100});
    const provider=new GeminiAgentModel('gemini-3.1-flash-lite','https://aiplatform.googleapis.com/v1/projects/test-project/locations/global/publishers/google','','vertex',()=>Promise.reject(new Error('Budget exhausted')),sdkClient(generate,count));
    await expect(provider.complete([],[],signal)).rejects.toThrow(/Budget/);expect(count).toHaveBeenCalledTimes(1);expect(generate).not.toHaveBeenCalled();
    vi.stubEnv('AGENT_ENABLED_UNTIL','2020-01-01');
    await expect(provider.complete([],[],signal)).rejects.toThrow(/paused/);expect(count).toHaveBeenCalledTimes(1);
  });
  it('allows the two reviewed Assistant models and keeps the campus image model separate',()=>{
    vi.stubEnv('AGENT_PROVIDER','vertex');vi.stubEnv('AGENT_GOOGLE_PROJECT','eduera-511111');vi.stubEnv('AGENT_MODEL','gemini-3.8-flash');
    expect(agentSettings().model).toBe('gemini-3.8-flash');
    expect(campusSceneVertexSettings().model).toBe('gemini-3.1-flash-lite');
    expect(()=>createAgentModel()).toThrow(/budget/);
    vi.stubEnv('AGENT_MODEL','gemini-3.1-flash-lite');
    expect(agentSettings().model).toBe('gemini-3.1-flash-lite');
    vi.stubEnv('AGENT_MODEL','expensive-model');expect(()=>agentSettings()).toThrow(/approved/);
  });
  it('uses provider-aware context limits and validates an explicit compaction window',()=>{
    vi.stubEnv('AGENT_PROVIDER','ollama');vi.stubEnv('AGENT_CONTEXT_WINDOW_TOKENS','');
    expect(()=>agentContextWindowTokens()).toThrow();
    vi.stubEnv('AGENT_CONTEXT_WINDOW_TOKENS','4096');expect(agentContextWindowTokens()).toBe(4096);
    vi.stubEnv('AGENT_CONTEXT_WINDOW_TOKENS','4000001');expect(()=>agentContextWindowTokens()).toThrow();
    vi.stubEnv('AGENT_CONTEXT_WINDOW_TOKENS','1048576');expect(agentContextWindowTokens()).toBe(1048576);
  });
  it('uses native Ollama tools without thinking or streaming',async()=>{
    const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({done:true,message:{content:'',tool_calls:[{function:{name:tool.name,arguments:{}}}]}})));
    vi.stubGlobal('fetch',fetcher);
    const result=await new OllamaAgentModel('qwen3:8b','http://localhost:11434').complete([{role:'user',content:'attendance'}],[tool],signal);
    expect(result.calls[0]).toMatchObject({name:tool.name,arguments:{}});
    expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toMatchObject({model:'qwen3:8b',think:false,stream:false});
  });
  it('narrows local Ollama to the resolved action tool',async()=>{
    const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({done:true,message:{content:'',tool_calls:[{function:{name:tool.name,arguments:{}}}]}})));
    vi.stubGlobal('fetch',fetcher);
    const unrelated={name:'send_message',description:'Send a message',parameters:{type:'object',properties:{},additionalProperties:false}};
    await new OllamaAgentModel('qwen3:8b','http://localhost:11434').complete([{role:'user',content:'Do it'}],[unrelated,tool],signal,{required:[tool.name]});
    expect(JSON.parse(fetcher.mock.calls[0]![1].body).tools).toEqual([{type:'function',function:{name:tool.name,description:tool.description,parameters:tool.parameters}}]);
  });
  it('serializes compatible assistant calls and tool-call IDs',async()=>{
    const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'Checked'}}]})));
    vi.stubGlobal('fetch',fetcher);
    await new CompatibleAgentModel('local-custom','https://model.example/v1','key').complete([{role:'assistant',content:'',calls:[{id:'c1',name:tool.name,arguments:{}}]},{role:'tool',content:'{}',callId:'c1'}],[tool],signal,{required:[tool.name]});
    const body=JSON.parse(fetcher.mock.calls[0]![1].body);expect(body.messages[0].tool_calls[0].function.arguments).toBe('{}');expect(body.messages[1].tool_call_id).toBe('c1');expect(body.parallel_tool_calls).toBe(false);
    expect(body.tool_choice).toEqual({type:'function',function:{name:tool.name}});
  });
  it('retains native OpenAI reasoning and tool outputs without storing server-side',async()=>{
    const output=[{type:'reasoning',id:'r1',summary:[]},{type:'function_call',id:'f1',call_id:'c1',name:tool.name,arguments:'{}'}];
    const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({status:'completed',output}))).mockResolvedValueOnce(new Response(JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'Checked'}]}]})));
    vi.stubGlobal('fetch',fetcher);
    const provider=new OpenAIResponsesModel('configured-model','https://api.openai.com/v1','key');
    const messages=[{role:'user' as const,content:'attendance'}];
    const first=await provider.complete(messages,[tool],signal);
    const second=await provider.complete([...messages,{role:'assistant',content:'',calls:first.calls},{role:'tool',content:'{"percentage":93}',callId:'c1'}],[tool],signal);
    const body=JSON.parse(fetcher.mock.calls[1]![1].body);expect(body.store).toBe(false);expect(body.input).toContainEqual(output[0]);expect(body.input).toContainEqual({type:'function_call_output',call_id:'c1',output:'{"percentage":93}'});expect(second.text).toBe('Checked');
  });
  it('fails closed on malformed arguments and incomplete responses',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({done:true,message:{tool_calls:[{function:{name:'bad',arguments:'invalid'}}]}}))));
    await expect(new OllamaAgentModel('qwen3:8b','http://localhost:11434').complete([],[],signal)).rejects.toThrow();
  });
  it('preserves Anthropic blocks and groups consecutive tool results',async()=>{
    const content=[{type:'tool_use',id:'c1',name:tool.name,input:{}}];
    const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({stop_reason:'tool_use',content}))).mockResolvedValueOnce(new Response(JSON.stringify({stop_reason:'end_turn',content:[{type:'text',text:'Checked'}]})));
    vi.stubGlobal('fetch',fetcher);
    const provider=new AnthropicAgentModel('configured-model','https://api.anthropic.com/v1','key');
    const first=await provider.complete([{role:'system',content:'Follow app rules'},{role:'user',content:'attendance'}],[tool],signal);
    await provider.complete([{role:'system',content:'Follow app rules'},{role:'user',content:'attendance'},{role:'assistant',content:'',calls:first.calls},{role:'tool',content:'{}',callId:'c1'}],[tool],signal);
    const body=JSON.parse(fetcher.mock.calls[1]![1].body);expect(body.system).toBe('Follow app rules');expect(body.messages[1].content).toEqual(content);expect(body.messages[2].content[0]).toMatchObject({type:'tool_result',tool_use_id:'c1'});
    expect(fetcher.mock.calls[0]![1].headers['x-api-key']).toBe('key');
  });
  it('never silently falls back to a cloud provider',()=>{
    vi.stubEnv('AGENT_PROVIDER','openai');vi.stubEnv('AGENT_API_KEY','');
    expect(()=>createAgentModel()).toThrow(/API key/);
  });
  it('preserves Gemini signatures and function-response IDs without exposing thoughts',async()=>{
    const content={role:'model',parts:[{thought:true,text:'private'},{functionCall:{id:'c1',name:tool.name,args:{}},thoughtSignature:'opaque-signature'}]};
    const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({candidates:[{finishReason:'STOP',content}]}))).mockResolvedValueOnce(new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{role:'model',parts:[{text:'Checked'}]}}]})));
    vi.stubGlobal('fetch',fetcher);
    const provider=new GeminiAgentModel('configured-model','https://generativelanguage.googleapis.com/v1beta','key');
    const messages=[{role:'user' as const,content:'attendance'}];const first=await provider.complete(messages,[tool],signal);
    expect(first.text).not.toContain('private');
    await provider.complete([...messages,{role:'assistant',content:'',calls:first.calls},{role:'tool',name:tool.name,content:'{}',callId:'c1'}],[tool],signal);
    const body=JSON.parse(fetcher.mock.calls[1]![1].body);expect(body.contents[1]).toEqual(content);expect(body.contents[2].parts[0].functionResponse).toMatchObject({id:'c1',name:tool.name,response:{}});
    expect(new Headers(fetcher.mock.calls[0]![1].headers).get('x-goog-api-key')).toBe('key');
  });
  it('requires explicit cloud models and refuses insecure remote endpoints',()=>{
    vi.stubEnv('AGENT_PROVIDER','openai-compatible');vi.stubEnv('AGENT_MODEL','');expect(()=>createAgentModel()).toThrow(/AGENT_MODEL/);
    vi.stubEnv('AGENT_BASE_URL','http://model.example/v1');expect(()=>agentSettings()).toThrow(/HTTPS/);
  });
  it.each([{payload:[{name:'record_attendance'}]},{payload:null},{payload:'No matches'},{payload:42}])('wraps non-object Gemini tool results in a valid response object: %j',async ({payload})=>{
    const content={role:'model',parts:[{functionCall:{id:'discovery',name:tool.name,args:{}},thoughtSignature:'opaque'}]};
    const generate=vi.fn().mockResolvedValueOnce({candidates:[{finishReason:'STOP',content}]}).mockResolvedValueOnce({candidates:[{finishReason:'STOP',content:{role:'model',parts:[{text:'Ready'}]}}]});
    const provider=new GeminiAgentModel('test','https://unused.test','key','gemini',undefined,sdkClient(generate));
    const messages=[{role:'user' as const,content:'Find the operation for my earlier request'}];
    const first=await provider.complete(messages,[tool],signal);
    await provider.complete([...messages,{role:'assistant',content:'',calls:first.calls},{role:'tool',name:tool.name,callId:'discovery',content:JSON.stringify(payload)}],[tool],signal);
    expect(generate.mock.calls[1]![0].contents[2].parts[0].functionResponse).toMatchObject({id:'discovery',response:{result:payload}});
  });
  it('bounds provider response bytes before parsing',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('x'.repeat(256001))));
    await expect(new OllamaAgentModel('qwen3:8b','http://localhost:11434').complete([],[],signal)).rejects.toThrow(/too_large/);
  });
  it('does not expose remote provider error bodies',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('secret credential',{status:500})));
    await expect(new OllamaAgentModel('qwen3:8b','http://localhost:11434').complete([],[],signal)).rejects.toThrow('Model service returned HTTP 500.');
  });
});

describe('Gemini recovery through the official SDK',()=>{
  const good={candidates:[{finishReason:'STOP',content:{role:'model',parts:[{text:'Checked evidence'}]}}]} as GenerateContentResponse;
  it.each(['MALFORMED_FUNCTION_CALL','UNEXPECTED_TOOL_CALL','MAX_TOKENS'])('recovers %s without exposing or dispatching partial calls',async finishReason=>{
    vi.stubEnv('AGENT_PROVIDER','vertex');vi.stubEnv('AGENT_ENABLED_UNTIL',new Date(Date.now()+86400000).toISOString());
    const generate=vi.fn().mockResolvedValueOnce({candidates:[{finishReason,content:{role:'model',parts:[{functionCall:{name:'unsafe',args:{secret:'do not log'}}}]}}]}).mockResolvedValueOnce(good);
    const reserve=vi.fn().mockResolvedValue(undefined),diagnostic=vi.fn().mockResolvedValue(undefined);
    const provider=new GeminiAgentModel('gemini-3.1-flash-lite','https://unused.test','','vertex',reserve,sdkClient(generate),diagnostic);
    expect((await provider.complete([{role:'user',content:'Analyze records'}],[tool],signal)).text).toBe('Checked evidence');
    expect(reserve).toHaveBeenCalledTimes(2);expect(diagnostic).toHaveBeenCalledWith(expect.objectContaining({attempt:1,retrying:true}));
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain('secret');
    expect(JSON.stringify(generate.mock.calls[1]![0].contents)).not.toContain('unsafe');
  });
  it('retries 429 but never repeats the application tool result or loses its signature',async()=>{
    const signed={role:'model',parts:[{functionCall:{id:'read1',name:tool.name,args:{}},thoughtSignature:'opaque'}]};
    const generate=vi.fn().mockResolvedValueOnce({candidates:[{finishReason:'STOP',content:signed}]}).mockRejectedValueOnce(new ApiError({status:429,message:'PRIVATE BODY'})).mockResolvedValueOnce(good);
    const provider=new GeminiAgentModel('test','https://unused.test','key','gemini',undefined,sdkClient(generate));
    const messages=[{role:'user' as const,content:'Check records'}];const first=await provider.complete(messages,[tool],signal);
    await provider.complete([...messages,{role:'assistant',content:'',calls:first.calls},{role:'tool',name:tool.name,callId:'read1',content:'{"value":42}'}],[tool],signal);
    const history=generate.mock.calls[2]![0].contents;
    expect(history.filter((x:any)=>x.role==='model')).toEqual([signed,good.candidates![0]!.content]);
    expect(history.filter((x:any)=>x.parts?.[0]?.functionResponse)).toHaveLength(1);
  });
  it.each([400,401,403])('does not retry invalid/auth HTTP %s or expose provider bodies',async status=>{
    const generate=vi.fn().mockRejectedValue(new ApiError({status,message:'PRIVATE BODY'}));
    const provider=new GeminiAgentModel('test','https://unused.test','key','gemini',undefined,sdkClient(generate));
    await expect(provider.complete([],[],signal)).rejects.toMatchObject({code:'http',status});expect(generate).toHaveBeenCalledTimes(1);
  });
  it('never retries safety refusals, honours cancellation, and caps failed generation attempts',async()=>{
    const generate=vi.fn().mockResolvedValue({candidates:[{finishReason:'SAFETY'}]});
    const provider=new GeminiAgentModel('test','https://unused.test','key','gemini',undefined,sdkClient(generate));
    await expect(provider.complete([],[],signal)).rejects.toMatchObject({code:'blocked'});expect(generate).toHaveBeenCalledTimes(1);
    await expect(provider.complete([],[],AbortSignal.abort())).rejects.toThrow();expect(generate).toHaveBeenCalledTimes(1);
    generate.mockReset().mockResolvedValue({candidates:[{finishReason:'MALFORMED_FUNCTION_CALL'}]});
    await expect(provider.complete([],[],signal)).rejects.toBeInstanceOf(ModelFailure);expect(generate).toHaveBeenCalledTimes(3);
  });
});

describe('Gemini 3.8 Flash through Vertex',()=>{
  const answer={candidates:[{finishReason:'STOP',content:{role:'model',parts:[{text:'Checked'}]}}]};
  const request=[{role:'user' as const,content:'Check attendance'}];
  const vertexProvider=(generate:ReturnType<typeof vi.fn>,diagnostic?:ReturnType<typeof vi.fn>)=>{
    vi.stubEnv('AGENT_PROVIDER','vertex');
    vi.stubEnv('AGENT_ENABLED_UNTIL',new Date(Date.now()+86400000).toISOString());
    const budget=vi.fn().mockResolvedValue(undefined);
    const model=new GeminiAgentModel('gemini-3.8-flash','https://unused.test','','vertex',budget,sdkClient(generate),diagnostic);
    return {model,budget};
  };

  it.each([[undefined,'MEDIUM',4096],['high','HIGH',8192]] as const)('reserves the full %s thinking envelope and sends only supported generation parameters',async(effort,thinkingLevel,maxOutputTokens)=>{
    const generate=vi.fn().mockResolvedValue(answer);
    const {model,budget}=vertexProvider(generate);
    await expect(model.complete(request,[tool],signal,undefined,effort)).resolves.toMatchObject({text:'Checked'});
    expect(budget).toHaveBeenCalledWith(123,maxOutputTokens);
    expect(generate.mock.calls[0]![0].config).toMatchObject({maxOutputTokens,thinkingConfig:{thinkingLevel},automaticFunctionCalling:{disable:true}});
    expect(generate.mock.calls[0]![0].config).not.toHaveProperty('candidateCount');
  });

  it('rejects incomplete, duplicate or mismatched tool results before sending the exact signed batch',async()=>{
    const generated={role:'model',parts:[
      {functionCall:{name:tool.name,id:'a',args:{}},thoughtSignature:'opaque-signature'},
      {functionCall:{name:tool.name,args:{}}},
    ]};
    const generate=vi.fn().mockResolvedValueOnce({candidates:[{finishReason:'STOP',content:generated}]}).mockResolvedValueOnce(answer);
    const {model,budget}=vertexProvider(generate);
    const first=await model.complete(request,[tool],signal);
    const reply={role:'assistant' as const,content:first.text,calls:first.calls};
    const result1={role:'tool' as const,name:tool.name,callId:first.calls[0]!.id,content:'{"value":42}'};
    const result2={role:'tool' as const,name:tool.name,callId:first.calls[1]!.id,content:'[1,2]'};
    for(const results of [[result1],[result1,result1],[{...result1,name:'wrong'},result2],[result1,result2,result2]]){
      await expect(model.complete([...request,reply,...results],[tool],signal)).rejects.toMatchObject({code:'malformed_call'});
    }
    expect(generate).toHaveBeenCalledTimes(1);
    expect(budget).toHaveBeenCalledTimes(1);
    await expect(model.complete([...request,reply,result1,result2],[tool],signal)).resolves.toMatchObject({text:'Checked'});
    const contents=generate.mock.calls[1]![0].contents;
    expect(contents.slice(0,3)).toEqual([
      {role:'user',parts:[{text:'Check attendance'}]},
      generated,
      {role:'user',parts:[
        {functionResponse:{id:'a',name:tool.name,response:{value:42}}},
        {functionResponse:{name:tool.name,response:{result:[1,2]}}},
      ]},
    ]);
  });

  it('retries a truncated tool follow-up with its original signed batch',async()=>{
    const signed={role:'model',parts:[{functionCall:{id:'a',name:tool.name,args:{}},thoughtSignature:'opaque-signature'}]};
    const snapshots:unknown[]=[];
    const generate=vi.fn().mockResolvedValueOnce({candidates:[{finishReason:'STOP',content:signed}]})
      .mockImplementationOnce(({contents})=>{snapshots.push(structuredClone(contents));return {candidates:[{finishReason:'MAX_TOKENS'}]};})
      .mockImplementationOnce(({contents})=>{snapshots.push(structuredClone(contents));return answer;});
    const {model,budget}=vertexProvider(generate);
    await model.complete(request,[tool],signal);
    await model.complete([...request,{role:'tool',name:tool.name,callId:'a',content:'{"value":42}'}],[tool],signal);
    expect(snapshots[0]).toEqual(snapshots[1]);
    expect(budget.mock.calls).toEqual([[123,4096],[123,4096],[123,4096]]);
  });

  it('changes a single completion to High and preserves both signed tool turns when Medium resumes',async()=>{
    const medium={role:'model',parts:[{functionCall:{id:'medium-call',name:tool.name,args:{}},thoughtSignature:'medium-signature'}]};
    const high={role:'model',parts:[{functionCall:{id:'high-call',name:tool.name,args:{}},thoughtSignature:'high-signature'}]};
    const generate=vi.fn()
      .mockResolvedValueOnce({candidates:[{finishReason:'STOP',content:medium}]})
      .mockResolvedValueOnce({candidates:[{finishReason:'STOP',content:high}]})
      .mockResolvedValueOnce(answer);
    const {model,budget}=vertexProvider(generate);
    const first=await model.complete(request,[tool],signal);
    const escalation=[...request,{role:'assistant' as const,content:first.text,calls:first.calls},
      {role:'tool' as const,name:tool.name,callId:'medium-call',content:'{"code":"validation"}'}];
    const second=await model.complete(escalation,[tool],signal,undefined,'high');
    await expect(model.complete([...escalation,{role:'assistant',content:second.text,calls:second.calls},
      {role:'tool',name:tool.name,callId:'high-call',content:'{"value":42}'}],[tool],signal)).resolves.toMatchObject({text:'Checked'});
    expect(generate.mock.calls.map(([input])=>input.config.thinkingConfig.thinkingLevel)).toEqual(['MEDIUM','HIGH','MEDIUM']);
    expect(budget.mock.calls).toEqual([[123,4096],[123,8192],[123,4096]]);
    expect(generate.mock.calls[2]![0].contents.slice(0,5)).toEqual([
      {role:'user',parts:[{text:'Check attendance'}]},
      medium,
      {role:'user',parts:[{functionResponse:{id:'medium-call',name:tool.name,response:{code:'validation'}}}]},
      high,
      {role:'user',parts:[{functionResponse:{id:'high-call',name:tool.name,response:{value:42}}}]},
    ]);
  });

  it('reserves and attempts a High generation once when its provider response fails',async()=>{
    const generate=vi.fn().mockRejectedValue(new ApiError({status:429,message:'PRIVATE BODY'}));
    const diagnostic=vi.fn().mockResolvedValue(undefined);
    const {model,budget}=vertexProvider(generate,diagnostic);
    await expect(model.complete(request,[tool],signal,undefined,'high')).rejects.toMatchObject({code:'http',status:429});
    expect(generate).toHaveBeenCalledTimes(1);
    expect(budget.mock.calls).toEqual([[123,8192]]);
    expect(diagnostic).toHaveBeenCalledOnce();
    expect(diagnostic).toHaveBeenCalledWith({code:'http',status:429,attempt:1,retrying:false});
  });

  it('keeps a signed text answer only once when the application continues the turn',async()=>{
    const signed={role:'model',parts:[{text:'Checked',thoughtSignature:'opaque-signature'}]};
    const generate=vi.fn().mockResolvedValueOnce({candidates:[{finishReason:'STOP',content:signed}]}).mockResolvedValueOnce(answer);
    const {model}=vertexProvider(generate);
    await model.complete(request,[tool],signal);
    await model.complete([...request,{role:'assistant',content:'Checked'},{role:'user',content:'Check next week too'}],[tool],signal);
    expect(generate.mock.calls[1]![0].contents.slice(0,3)).toEqual([
      {role:'user',parts:[{text:'Check attendance'}]},signed,{role:'user',parts:[{text:'Check next week too'}]},
    ]);
  });
});
