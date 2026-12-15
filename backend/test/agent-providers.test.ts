import { afterEach,describe,expect,it,vi } from 'vitest';
import { GeminiAgentModel,OllamaAgentModel,createAgentModel,agentContextWindowTokens,agentSettings } from '../src/agent/providers.js';
import { ApiError, type GoogleGenAI, type GenerateContentResponse } from '@google/genai';
import { ModelFailure } from '../src/agent/model-errors.js';
import { campusSceneVertexSettings } from '../src/agent/vertex-auth.js';
import { assistantInputTool, assistantInputToolArguments } from '../src/agent/assistant-input-checkpoints.js';
const sdkClient=(generate:ReturnType<typeof vi.fn>,count=vi.fn().mockResolvedValue({totalTokens:123}))=>({models:{generateContent:generate,countTokens:count}} as unknown as Pick<GoogleGenAI,'models'>);
const tool={name:'read_attendance',description:'Read attendance',parameters:{type:'object',properties:{},additionalProperties:false}};
const signal=new AbortController().signal;
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});

type SdkProvider = 'openai' | 'anthropic' | 'openai-compatible';
const testModel = 'configured-model';
const testBase = 'https://model.example/v1';
const testKey = 'fixture-model-key';

function configuredSdkModel(provider: SdkProvider, base = testBase, key = testKey) {
  vi.stubEnv('AGENT_PROVIDER', provider);
  vi.stubEnv('AGENT_MODEL', testModel);
  vi.stubEnv('AGENT_BASE_URL', base);
  vi.stubEnv('AGENT_API_KEY', key);
  return createAgentModel();
}

function openAIResponse(output: unknown[], status = 'completed', incompleteDetails: unknown = null) {
  return Response.json({ id:'response-1', model:testModel, status, output, incomplete_details:incompleteDetails });
}

function openAIText(text: string) {
  return { type:'message', role:'assistant', id:'message-1', content:[{ type:'output_text', text, annotations:[] }] };
}

function anthropicResponse(content: unknown[], stopReason = 'end_turn') {
  return Response.json({ id:'message-1', type:'message', role:'assistant', model:testModel, stop_reason:stopReason,
    content, usage:{ input_tokens:12, output_tokens:8 } });
}

function compatibleResponse(message: Record<string, unknown>, finishReason = 'stop') {
  return Response.json({ id:'chat-1', model:testModel, choices:[{ index:0, finish_reason:finishReason,
    message:{ role:'assistant', ...message } }] });
}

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
  it('preserves the structured conversation form schema on Vertex and Gemini',async()=>{
    vi.stubEnv('AGENT_PROVIDER','vertex');vi.stubEnv('AGENT_ENABLED_UNTIL',new Date(Date.now()+86400000).toISOString());
    const generate=vi.fn().mockResolvedValue({candidates:[{finishReason:'STOP',content:{role:'model',parts:[{text:'Checked'}]}}]});
    const budget=vi.fn().mockResolvedValue(undefined);
    const vertex=new GeminiAgentModel('gemini-3.1-flash-lite','https://unused.test','','vertex',budget,sdkClient(generate));
    const gemini=new GeminiAgentModel('test','https://unused.test','key','gemini',undefined,sdkClient(generate));
    const request=[{role:'user' as const,content:'Find my timetable'}];
    for (const provider of [vertex,gemini]) await provider.complete(request,[assistantInputTool],signal);
    for (const [input] of generate.mock.calls) {
      expect(input.config.tools[0].functionDeclarations).toEqual([{name:assistantInputTool.name,
        description:assistantInputTool.description,parametersJsonSchema:assistantInputTool.parameters}]);
    }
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
  it('allows the reviewed Assistant models and keeps the campus image model separate',()=>{
    vi.stubEnv('AGENT_PROVIDER','vertex');vi.stubEnv('AGENT_GOOGLE_PROJECT','eduera-511111');
    for (const model of ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.1-flash-lite']) {
      vi.stubEnv('AGENT_MODEL',model);
      expect(agentSettings().model).toBe(model);
      expect(campusSceneVertexSettings().model).toBe('gemini-3.1-flash-lite');
    }
    expect(()=>createAgentModel()).toThrow(/budget/);
    for (const model of ['gemini-4-neon', 'expensive-model', 'toString', '']) {
      vi.stubEnv('AGENT_MODEL',model);
      expect(()=>agentSettings()).toThrow(/approved/);
    }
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
    const call={id:'c1',type:'function',function:{name:tool.name,arguments:'{}'}};
    const fetcher=vi.fn().mockResolvedValueOnce(compatibleResponse({content:null,tool_calls:[call]},'tool_calls'))
      .mockResolvedValueOnce(compatibleResponse({content:'Checked'}));
    vi.stubGlobal('fetch',fetcher);
    const model=configuredSdkModel('openai-compatible');
    const messages=[{role:'user' as const,content:'Check attendance'}];
    const first=await model.complete(messages,[tool],signal,{required:[tool.name]});
    expect(first.calls).toEqual([{id:'c1',name:tool.name,arguments:{}}]);
    expect(JSON.parse(fetcher.mock.calls[0]![1].body).tool_choice).toEqual({type:'function',function:{name:tool.name}});
    const result=await model.complete([...messages,{role:'assistant',content:first.text,calls:first.calls},
      {role:'tool',content:'{"percentage":93}',callId:'c1',name:tool.name}],[tool],signal);
    const body=JSON.parse(fetcher.mock.calls[1]![1].body);
    expect(body.messages[1].tool_calls).toEqual([call]);
    expect(body.messages[2]).toMatchObject({role:'tool',tool_call_id:'c1',content:'{"percentage":93}'});
    expect(body.parallel_tool_calls).toBe(false);
    expect(result.text).toBe('Checked');
  });
  it('retains native OpenAI reasoning and tool outputs without storing server-side',async()=>{
    const reasoning={type:'reasoning',id:'r1',summary:[],encrypted_content:'opaque-reasoning-token'};
    const call={type:'function_call',id:'f1',call_id:'c1',name:tool.name,arguments:'{}'};
    const fetcher=vi.fn().mockResolvedValueOnce(openAIResponse([reasoning,call]))
      .mockResolvedValueOnce(openAIResponse([openAIText('Checked')]));
    vi.stubGlobal('fetch',fetcher);
    const provider=configuredSdkModel('openai');
    const messages=[{role:'user' as const,content:'attendance'}];
    const first=await provider.complete(messages,[tool],signal);
    expect(first).toEqual({text:'',calls:[{id:'c1',name:tool.name,arguments:{}}]});
    const second=await provider.complete([...messages,{role:'assistant',content:first.text,calls:first.calls},
      {role:'tool',content:'{"percentage":93}',callId:'c1',name:tool.name}],[tool],signal);
    const firstBody=JSON.parse(fetcher.mock.calls[0]![1].body);
    const body=JSON.parse(fetcher.mock.calls[1]![1].body);
    expect(firstBody).toMatchObject({store:false,parallel_tool_calls:false,include:expect.arrayContaining(['reasoning.encrypted_content'])});
    expect(body.store).toBe(false);
    expect(body).not.toHaveProperty('previous_response_id');
    expect(body.input).toContainEqual(expect.objectContaining(reasoning));
    expect(body.input).toContainEqual(expect.objectContaining({type:'function_call',call_id:'c1',name:tool.name,arguments:'{}'}));
    expect(body.input).toContainEqual({type:'function_call_output',call_id:'c1',output:'{"percentage":93}'});
    expect(second.text).toBe('Checked');
  });
  it('fails closed on malformed arguments and incomplete responses',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({done:true,message:{tool_calls:[{function:{name:'bad',arguments:'invalid'}}]}}))));
    await expect(new OllamaAgentModel('qwen3:8b','http://localhost:11434').complete([],[],signal)).rejects.toThrow();
  });
  it('preserves Anthropic blocks and groups consecutive tool results',async()=>{
    const content=[{type:'thinking',thinking:'Provider reasoning',signature:'opaque-signature'},
      {type:'tool_use',id:'c1',name:tool.name,input:{}},{type:'tool_use',id:'c2',name:tool.name,input:{}}];
    const fetcher=vi.fn().mockResolvedValueOnce(anthropicResponse(content,'tool_use'))
      .mockResolvedValueOnce(anthropicResponse([{type:'text',text:'Checked'}]));
    vi.stubGlobal('fetch',fetcher);
    const provider=configuredSdkModel('anthropic');
    const messages=[{role:'system' as const,content:'Follow app rules'},{role:'user' as const,content:'attendance'}];
    const first=await provider.complete(messages,[tool],signal);
    expect(first).toEqual({text:'',calls:['c1','c2'].map(id=>({id,name:tool.name,arguments:{}}))});
    const result=await provider.complete([...messages,{role:'assistant',content:first.text,calls:first.calls},
      {role:'tool',content:'{"percentage":93}',callId:'c1',name:tool.name},
      {role:'tool',content:'{"percentage":86}',callId:'c2',name:tool.name}],[tool],signal);
    const body=JSON.parse(fetcher.mock.calls[1]![1].body);
    expect(body.system).toEqual([{type:'text',text:'Follow app rules'}]);
    expect(body.messages[1].content).toEqual(content);
    expect(body.messages[2]).toMatchObject({role:'user',content:[
      {type:'tool_result',tool_use_id:'c1'},{type:'tool_result',tool_use_id:'c2'},
    ]});
    expect(body.messages).toHaveLength(3);
    expect(result.text).toBe('Checked');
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

describe('direct AI SDK provider conformance',()=>{
  const callId='input-request-1';
  const args={capability:tool.name,known_arguments:{class_name:'"Primary" \\ Campus\nकक्षा 🎒'}};
  const request=[{role:'user' as const,content:'Help me check attendance'}];
  const availableTools=[assistantInputTool];
  const formCall={type:'function_call',id:'item-1',call_id:callId,name:assistantInputTool.name,arguments:JSON.stringify(args)};
  const compatibleCall={id:callId,type:'function',function:{name:assistantInputTool.name,arguments:JSON.stringify(args)}};
  const anthropicCall={type:'tool_use',id:callId,name:assistantInputTool.name,input:args};
  // Responses omits unsupported propertyNames. The owning Zod schema still validates keys.
  const openAIFormSchema=structuredClone(assistantInputTool.parameters) as {
    properties:{known_arguments:{propertyNames?:unknown}};
  };
  delete openAIFormSchema.properties.known_arguments.propertyNames;
  const routes=[
    {
      provider:'openai', path:'/responses', credential:['authorization',`Bearer ${testKey}`],
      offered:{type:'function',name:assistantInputTool.name,description:assistantInputTool.description,parameters:openAIFormSchema},
      reply:()=>openAIResponse([formCall]),
      malformed:()=>openAIResponse([{...formCall,arguments:'{"private provider payload"'}]),
      truncated:()=>openAIResponse([formCall],'incomplete',{reason:'max_output_tokens'}),
      refused:()=>openAIResponse([formCall,{...openAIText(''),content:[{type:'refusal',refusal:'private provider payload'}]}]),
    },
    {
      provider:'anthropic', path:'/messages', credential:['x-api-key',testKey],
      offered:{name:assistantInputTool.name,description:assistantInputTool.description,input_schema:assistantInputTool.parameters},
      reply:()=>anthropicResponse([anthropicCall],'tool_use'),
      malformed:()=>anthropicResponse([{...anthropicCall,input:['private provider payload']}],'tool_use'),
      truncated:()=>anthropicResponse([anthropicCall],'max_tokens'),
      refused:()=>anthropicResponse([anthropicCall,{type:'text',text:'private provider payload'}],'refusal'),
    },
    {
      provider:'openai-compatible', path:'/chat/completions', credential:['authorization',`Bearer ${testKey}`],
      offered:{type:'function',function:{name:assistantInputTool.name,description:assistantInputTool.description,parameters:assistantInputTool.parameters}},
      reply:()=>compatibleResponse({content:null,tool_calls:[compatibleCall]},'tool_calls'),
      malformed:()=>compatibleResponse({content:null,tool_calls:[{...compatibleCall,
        function:{...compatibleCall.function,arguments:'{"private provider payload"'}}]},'tool_calls'),
      truncated:()=>compatibleResponse({content:null,tool_calls:[compatibleCall]},'length'),
      refused:()=>compatibleResponse({content:null,refusal:'private provider payload',tool_calls:[compatibleCall]},'tool_calls'),
    },
  ] as const;

  it.each(routes)('returns the $provider tool proposal without executing it or making another request',async route=>{
    const fetcher=vi.fn().mockResolvedValueOnce(route.reply());
    vi.stubGlobal('fetch',fetcher);
    const model=configuredSdkModel(route.provider,`${testBase}/`);
    expect(model.provider).toBe(route.provider);
    expect(await model.complete(request,availableTools,signal)).toEqual({text:'',calls:[{id:callId,name:assistantInputTool.name,arguments:args}]});
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url,init]=fetcher.mock.calls[0]!;
    expect(String(url)).toBe(`${testBase}${route.path}`);
    expect(init).toMatchObject({method:'POST',redirect:'error'});
    expect(new Headers(init.headers).get(route.credential[0])).toBe(route.credential[1]);
    const body=JSON.parse(init.body);
    expect(body).toMatchObject({model:testModel,tools:[route.offered]});
    const sentSchema=route.provider==='anthropic' ? body.tools[0].input_schema
      : route.provider==='openai' ? body.tools[0].parameters : body.tools[0].function.parameters;
    expect(sentSchema).toEqual(route.provider==='openai' ? openAIFormSchema : assistantInputTool.parameters);
  });

  it.each(routes)('allows a batch of $provider tool proposals only when requested by the runner', async ({ provider }) => {
    const reads = [tool, { ...tool, name: 'read_timetable', description: 'Read timetable' }];
    const calls = reads.map(({ name }, index) => ({ id: `read-${index}`, name, arguments: {} }));
    const fetcher = vi.fn()
      .mockResolvedValueOnce(provider === 'openai'
        ? openAIResponse(calls.map(({ id, name }) => ({ type: 'function_call', id: `item-${id}`, call_id: id, name, arguments: '{}' })))
        : provider === 'anthropic'
          ? anthropicResponse(calls.map(({ id, name }) => ({ type: 'tool_use', id, name, input: {} })), 'tool_use')
          : compatibleResponse({ content: null, tool_calls: calls.map(({ id, name }) =>
            ({ id, type: 'function', function: { name, arguments: '{}' } })) }, 'tool_calls'))
      .mockResolvedValueOnce(provider === 'openai' ? openAIResponse([openAIText('Checked')])
        : provider === 'anthropic' ? anthropicResponse([{ type: 'text', text: 'Checked' }])
          : compatibleResponse({ content: 'Checked' }));
    vi.stubGlobal('fetch', fetcher);

    const model = configuredSdkModel(provider);
    const options = { allowParallelReads: true };
    const first = await model.complete(request, reads, signal, undefined, undefined, options);
    expect(first.calls).toEqual(calls);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await model.complete([...request, { role: 'assistant', content: first.text, calls: first.calls },
      ...calls.map(({ id, name }) => ({ role: 'tool' as const, content: '{}', callId: id, name }))],
    reads, signal);

    const [firstBody, secondBody] = fetcher.mock.calls.map(([, init]) => JSON.parse(init.body));
    if (provider === 'anthropic') {
      expect(firstBody.tool_choice).toMatchObject({ type: 'auto', disable_parallel_tool_use: false });
      expect(secondBody.tool_choice).toMatchObject({ type: 'auto', disable_parallel_tool_use: true });
      expect(secondBody.messages.at(-1).content.map((block: { tool_use_id: string }) => block.tool_use_id))
        .toEqual(calls.map(call => call.id));
    } else {
      expect(firstBody.parallel_tool_calls).toBe(true);
      expect(secondBody.parallel_tool_calls).toBe(false);
      const results = provider === 'openai'
        ? secondBody.input.filter((item: { type: string }) => item.type === 'function_call_output')
        : secondBody.messages.filter((item: { role: string }) => item.role === 'tool');
      expect(results.map((item: { call_id?: string; tool_call_id?: string }) => item.call_id ?? item.tool_call_id))
        .toEqual(calls.map(call => call.id));
    }
  });

  it.each(routes)('keeps a forced $provider tool choice serial', async route => {
    const fetcher = vi.fn().mockResolvedValueOnce(route.reply());
    vi.stubGlobal('fetch', fetcher);
    const model = configuredSdkModel(route.provider);
    await model.complete(request, availableTools, signal, { required: [assistantInputTool.name] }, undefined, { allowParallelReads: true });
    const body = JSON.parse(fetcher.mock.calls[0]![1].body);
    if (route.provider === 'anthropic') expect(body.tool_choice?.disable_parallel_tool_use).toBe(true);
    else expect(body.parallel_tool_calls).toBe(false);
  });

  it('retains the app-owned form field-name validation for Responses-compatible schemas',()=>{
    expect(assistantInputToolArguments.safeParse(args).success).toBe(true);
    expect(assistantInputToolArguments.safeParse({capability:tool.name,known_arguments:{'untrusted field name':'value'}}).success).toBe(false);
  });

  it.each(routes)('rejects an uncorrelated $provider tool result before sending it',async route=>{
    const fetcher=vi.fn().mockResolvedValueOnce(route.reply());
    vi.stubGlobal('fetch',fetcher);
    const model=configuredSdkModel(route.provider);
    const first=await model.complete(request,availableTools,signal);
    await expect(model.complete([...request,{role:'assistant',content:first.text,calls:first.calls},
      {role:'tool',name:assistantInputTool.name,callId:'different-call',content:'{}'}],availableTools,signal))
      .rejects.toMatchObject({code:'malformed_call'});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([undefined,''])('does not invent a compatible tool call ID for %j',async id=>{
    const fetcher=vi.fn().mockResolvedValueOnce(compatibleResponse({content:null,
      tool_calls:[{...compatibleCall,id}]},'tool_calls'));
    vi.stubGlobal('fetch',fetcher);
    await expect(configuredSdkModel('openai-compatible').complete(request,availableTools,signal))
      .rejects.toMatchObject({code:'malformed_call'});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  for (const [scenario,code] of [['malformed','malformed_call'],['truncated','output_limit'],['refused','blocked']] as const) {
    it.each(routes)(`rejects a ${scenario} $provider response without leaking the body or returning tools`,async route=>{
      const fetcher=vi.fn().mockResolvedValueOnce(route[scenario]());
      vi.stubGlobal('fetch',fetcher);
      const result=configuredSdkModel(route.provider).complete(request,availableTools,signal);
      await expect(result).rejects.toMatchObject({code});
      await expect(result).rejects.not.toThrow('private provider payload');
      expect(fetcher).toHaveBeenCalledTimes(1);
    });
  }

  it.each(routes)('keeps $provider errors redacted and makes one request on rate limit',async route=>{
    const fetcher=vi.fn().mockResolvedValueOnce(new Response('private provider payload',{status:429}));
    vi.stubGlobal('fetch',fetcher);
    const result=configuredSdkModel(route.provider).complete(request,availableTools,signal);
    await expect(result).rejects.toMatchObject({code:'http',status:429});
    await expect(result).rejects.toThrow('Model service returned HTTP 429.');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(routes)('rejects an oversized $provider response before SDK JSON parsing',async route=>{
    const fetcher=vi.fn().mockResolvedValueOnce(new Response('x'.repeat(256001)));
    vi.stubGlobal('fetch',fetcher);
    await expect(configuredSdkModel(route.provider).complete(request,availableTools,signal))
      .rejects.toMatchObject({code:'too_large'});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(routes)('does not return a $provider tool proposal when Stop arrives during the request',async route=>{
    const controller=new AbortController();
    const fetcher=vi.fn().mockImplementationOnce(()=>{
      controller.abort();
      return Promise.resolve(route.reply());
    });
    vi.stubGlobal('fetch',fetcher);
    await expect(configuredSdkModel(route.provider).complete(request,availableTools,controller.signal))
      .rejects.toMatchObject({name:'AbortError'});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('supports a compatible loopback without adding a fabricated bearer token',async()=>{
    const fetcher=vi.fn().mockResolvedValueOnce(compatibleResponse({content:'Checked'}));
    vi.stubGlobal('fetch',fetcher);
    const model=configuredSdkModel('openai-compatible','http://127.0.0.1:11434/v1','');
    expect(await model.complete(request,[],signal)).toEqual({text:'Checked',calls:[]});
    const [url,init]=fetcher.mock.calls[0]!;
    expect(String(url)).toBe('http://127.0.0.1:11434/v1/chat/completions');
    expect(new Headers(init.headers).has('authorization')).toBe(false);
  });
});

describe('Gemini recovery through the official SDK',()=>{
  const good={candidates:[{finishReason:'STOP',content:{role:'model',parts:[{text:'Checked evidence'}]}}]} as GenerateContentResponse;
  it.each(['MALFORMED_FUNCTION_CALL','UNEXPECTED_TOOL_CALL','MAX_TOKENS'])('recovers %s without exposing or dispatching partial calls',async finishReason=>{
    vi.stubEnv('AGENT_PROVIDER','vertex');vi.stubEnv('AGENT_ENABLED_UNTIL',new Date(Date.now()+86400000).toISOString());
    const generate=vi.fn().mockResolvedValueOnce({candidates:[{finishReason,content:{role:'model',parts:[{functionCall:{name:'unsafe',args:{secret:'do not log'}}}]}}]}).mockResolvedValueOnce(good);
    const reserve=vi.fn().mockResolvedValue(undefined),diagnostic=vi.fn().mockResolvedValue(undefined);
    const count=vi.fn().mockResolvedValue({totalTokens:123});
    const provider=new GeminiAgentModel('gemini-3.1-flash-lite','https://unused.test','','vertex',reserve,sdkClient(generate,count),diagnostic);
    expect((await provider.complete([{role:'user',content:'Analyze records'}],[tool],signal)).text).toBe('Checked evidence');
    expect(count).toHaveBeenCalledTimes(2);
    expect(reserve).toHaveBeenCalledTimes(2);expect(diagnostic).toHaveBeenCalledWith(expect.objectContaining({attempt:1,retrying:true}));
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain('secret');
    expect(JSON.stringify(generate.mock.calls[1]![0].contents)).not.toContain('unsafe');
  });
  it('reuses an unchanged request token count and independently admits each generation attempt',async()=>{
    vi.stubEnv('AGENT_PROVIDER','vertex');
    vi.stubEnv('AGENT_ENABLED_UNTIL',new Date(Date.now()+86400000).toISOString());
    const generate=vi.fn().mockRejectedValueOnce(new ApiError({status:503,message:'Private provider response'})).mockResolvedValueOnce(good);
    const count=vi.fn().mockResolvedValue({totalTokens:125}), reserve=vi.fn().mockResolvedValue(undefined), timing=vi.fn();
    const model=new GeminiAgentModel('gemini-3.8-flash','https://unused.test','','vertex',reserve,sdkClient(generate,count),undefined,timing);
    await model.complete([{role:'user',content:'Private prompt'}],[tool],signal);
    expect(count).toHaveBeenCalledTimes(1);
    expect(reserve.mock.calls).toEqual([[125,4096],[125,4096]]);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(timing.mock.calls.map(([event])=>[event.phase,event.attempt,event.succeeded])).toEqual([
      ['count_tokens',1,true],['reserve_allowance',1,true],['generate',1,false],['reserve_allowance',2,true],['generate',2,true],
    ]);
    expect(JSON.stringify(timing.mock.calls)).not.toContain('Private');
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

describe('bounded signed Gemini turns through Vertex',()=>{
  const answer={candidates:[{finishReason:'STOP',content:{role:'model',parts:[{text:'Checked'}]}}]};
  const request=[{role:'user' as const,content:'Check attendance'}];
  const vertexProvider=(generate:ReturnType<typeof vi.fn>,diagnostic?:ReturnType<typeof vi.fn>,modelId='gemini-3.8-flash')=>{
    vi.stubEnv('AGENT_PROVIDER','vertex');
    vi.stubEnv('AGENT_ENABLED_UNTIL',new Date(Date.now()+86400000).toISOString());
    const budget=vi.fn().mockResolvedValue(undefined);
    const model=new GeminiAgentModel(modelId,'https://unused.test','','vertex',budget,sdkClient(generate),diagnostic);
    return {model,budget};
  };

  it.each([
    ['gemini-3.8-flash',undefined,'MEDIUM',4096],['gemini-3.8-flash','high','HIGH',8192],
    ['gemini-4-hydrogen',undefined,'LOW',4096],['gemini-4-hydrogen','high','HIGH',8192],
  ] as const)('%s reserves the full %s thinking envelope and sends only supported parameters',async(modelId,effort,thinkingLevel,maxOutputTokens)=>{
    const generate=vi.fn().mockResolvedValue(answer);
    const {model,budget}=vertexProvider(generate,undefined,modelId);
    await expect(model.complete(request,[tool],signal,undefined,effort)).resolves.toMatchObject({text:'Checked'});
    expect(budget).toHaveBeenCalledWith(123,maxOutputTokens);
    expect(generate.mock.calls[0]![0].config).toMatchObject({maxOutputTokens,thinkingConfig:{thinkingLevel},automaticFunctionCalling:{disable:true}});
    expect(generate.mock.calls[0]![0].config).not.toHaveProperty('candidateCount');
  });

  it('relays Hydrogen native tool IDs and all signed parts in the original order',async()=>{
    const signed={role:'model',parts:[
      {functionCall:{name:tool.name,id:'hydrogen-1',args:{}},thoughtSignature:'call-signature'},
      {functionCall:{name:tool.name,id:'hydrogen-2',args:{}}},
    ]};
    const signedAnswer={role:'model',parts:[{text:'Checked',thoughtSignature:'answer-signature'}]};
    const response=(content:unknown)=>({candidates:[{finishReason:'STOP',content}]});
    const generate=vi.fn().mockResolvedValueOnce(response(signed)).mockResolvedValueOnce(response(signedAnswer)).mockResolvedValueOnce(answer);
    const {model}=vertexProvider(generate,undefined,'gemini-4-hydrogen');
    const first=await model.complete(request,[tool],signal);
    expect(first.calls.map(call=>call.id)).toEqual(['hydrogen-1','hydrogen-2']);
    const outputs=first.calls.map((call,index)=>({role:'tool' as const,name:call.name,callId:call.id,content:JSON.stringify({index})}));
    const exchange=[...request,{role:'assistant' as const,content:first.text,calls:first.calls},...outputs];
    await expect(model.complete(exchange,[tool],signal)).resolves.toEqual({text:'Checked',calls:[]});
    await expect(model.complete([...exchange,{role:'assistant',content:'Checked'},{role:'user',content:'Check again'}],[tool],signal))
      .resolves.toMatchObject({text:'Checked'});
    expect(generate.mock.calls[2]![0].contents.slice(0,5)).toEqual([
      {role:'user',parts:[{text:'Check attendance'}]},
      signed,
      {role:'user',parts:[
        {functionResponse:{name:tool.name,id:'hydrogen-1',response:{index:0}}},
        {functionResponse:{name:tool.name,id:'hydrogen-2',response:{index:1}}},
      ]},
      signedAnswer,
      {role:'user',parts:[{text:'Check again'}]},
    ]);
  });

  it.each([
    ['missing ID',undefined,'hydrogen-2','call-signature',undefined],
    ['blank ID','  ','hydrogen-2','call-signature',undefined],
    ['duplicate ID','hydrogen-1','hydrogen-1','call-signature',undefined],
    ['missing signature','hydrogen-1','hydrogen-2',undefined,undefined],
    ['signature on the second call','hydrogen-1','hydrogen-2','call-signature','unexpected-signature'],
  ] as const)('does not release any Hydrogen tool call with %s',async(_label,firstId,secondId,firstSignature,secondSignature)=>{
    const generate=vi.fn().mockResolvedValue({candidates:[{finishReason:'STOP',content:{role:'model',parts:[
      {functionCall:{name:tool.name,id:firstId,args:{}},thoughtSignature:firstSignature},
      {functionCall:{name:tool.name,id:secondId,args:{}},thoughtSignature:secondSignature},
    ]}}]});
    const {model,budget}=vertexProvider(generate,undefined,'gemini-4-hydrogen');
    await expect(model.complete(request,[tool],signal,undefined,'high')).rejects.toMatchObject({code:'malformed_call'});
    expect(generate).toHaveBeenCalledOnce();
    expect(budget).toHaveBeenCalledWith(123,8192);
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
