import { z } from 'zod';
import { VertexGenAI, vertexSettings } from './vertex-auth.js';
import { assertAgentEnabled } from './limits.js';
import { ModelFailure, type ModelDiagnostic } from './model-errors.js';
import { ApiError, GoogleGenAI, FunctionCallingConfigMode, type Content, type GenerateContentConfig, type Tool } from '@google/genai';
import pRetry from 'p-retry';
import { AiSdkAgentModel } from './ai-sdk-model.js';
import { vertexModelPolicy } from './vertex-model-policy.js';

export type ModelBudget = (inputTokens: number, maxOutputTokens: number) => Promise<void>;
export type AgentThinkingEffort = 'medium' | 'high';
export type ModelTiming = { phase: 'count_tokens' | 'reserve_allowance' | 'generate'; attempt: number; elapsed_ms: number; succeeded: boolean };


export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}
export interface ToolCall { id: string; name: string; arguments: Record<string, unknown> }
export interface ModelMessage { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; calls?: ToolCall[]; callId?: string; name?: string }
export interface ModelReply { text: string; calls: ToolCall[] }
export interface ToolChoice { required: string[] }
export type ModelToolOptions = { allowParallelReads?: boolean };
export interface AgentModel {
  readonly provider: string;
  readonly model: string;
  complete(messages: ModelMessage[], tools: ToolDefinition[], signal: AbortSignal, choice?:ToolChoice,
    thinkingEffort?:AgentThinkingEffort, options?:ModelToolOptions): Promise<ModelReply>;
}

const settings = z.object({
  provider: z.enum(['ollama', 'openai', 'openai-compatible', 'anthropic', 'gemini', 'vertex']).default('ollama'),
  model: z.string().max(160).default(''),
  base: z.string().url().refine(value => {
    const url=new URL(value);
    return !url.username && !url.password && (url.protocol==='https:' || (url.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)));
  }, 'Model endpoints must use HTTPS, except local loopback providers.'),
  key: z.string().optional(),
});
export function agentSettings() {
  const provider = process.env.AGENT_PROVIDER ?? 'ollama';
  if (provider === 'vertex') return { provider: 'vertex' as const, ...vertexSettings(), key: undefined };
  return settings.parse({ provider, model: process.env.AGENT_MODEL ?? (provider === 'ollama' ? 'qwen3:8b' : undefined),
    base: process.env.AGENT_BASE_URL ?? (provider === 'ollama' ? 'http://127.0.0.1:11434' : provider === 'anthropic' ? 'https://api.anthropic.com/v1' : provider === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta' : 'https://api.openai.com/v1'),
    key: process.env.AGENT_API_KEY });
}

export function agentContextWindowTokens() {
  const override=process.env.AGENT_CONTEXT_WINDOW_TOKENS;
  if(override!==undefined)return z.coerce.number().int().min(4096).max(4_000_000).parse(override);
  const provider=agentSettings().provider;
  if(provider==='ollama')return 16_384;
  if(provider==='anthropic')return 200_000;
  if(provider==='gemini'||provider==='vertex')return 1_048_576;
  if(provider==='openai')return 128_000;
  return 32_768;
}

function argumentsObject(value: unknown): Record<string, unknown> {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
  return z.record(z.string(), z.unknown()).parse(parsed);
}
async function post(url: string, body: unknown, signal: AbortSignal, key?: string, extraHeaders: Record<string,string> = {}) {
  let response: Response;
  try {
    response = await fetch(url, { method: 'POST', redirect: 'error', signal,
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}), ...extraHeaders }, body: JSON.stringify(body) });
  } catch { signal.throwIfAborted(); throw new ModelFailure('network'); }
  // Never persist provider errors verbatim: they can contain credentials or prompt data.
  if (!response.ok) { await response.body?.cancel(); throw new ModelFailure('http',response.status); }
  const reader=response.body?.getReader();
  if (!reader) throw new ModelFailure('empty_response');
  const chunks:Uint8Array[]=[];let size=0;
  while (true) {
    const {done,value}=await reader.read();if(done)break;
    size+=value.byteLength;
    if(size>256_000){await reader.cancel();throw new ModelFailure('too_large');}
    chunks.push(value);
  }
  const raw=Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(raw) as Record<string, any>; }
  catch { throw new ModelFailure('invalid_json'); }
}
function functions(tools: ToolDefinition[]) {
  return tools.map(tool => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters } }));
}

export class OllamaAgentModel implements AgentModel {
  readonly provider = 'ollama';
  constructor(readonly model: string, private readonly base: string) {}
  async complete(messages: ModelMessage[], tools: ToolDefinition[], signal: AbortSignal, choice?:ToolChoice): Promise<ModelReply> {
    // Ollama's native chat API has no tool_choice field. When orchestration has
    // already resolved one action, expose only that tool so the same concise
    // action contract works locally without provider-specific prompt tricks.
    const offered=choice?.required.length?tools.filter(tool=>choice.required.includes(tool.name)):tools;
    const response = await post(`${this.base.replace(/\/$/, '')}/api/chat`, {
      model: this.model, stream: false, think: false, keep_alive: '10m',
      options: { temperature: 0, num_ctx: 16384, num_predict: 1400 },
      tools: functions(offered), messages: messages.map(message => ({ role: message.role, content: message.content,
        ...(message.name ? { tool_name: message.name } : {}),
        ...(message.calls?.length ? { tool_calls: message.calls.map(call => ({ function: { name: call.name, arguments: call.arguments } })) } : {}),
      })),
    }, signal);
    if (!response.message || response.done === false) throw new Error('Incomplete model response.');
    return { text: String(response.message.content ?? '').slice(0, 12000),
      calls: (response.message.tool_calls ?? []).map((call: any, index: number) => ({ id: `call_${index}`, name: String(call.function?.name ?? ''), arguments: argumentsObject(call.function?.arguments) })) };
  }
}

const googleHttpOptions = { timeout:60_000,retryOptions:{ attempts:1 } };
const vertexCountDeadlineMs = 4_000;

async function withProviderDeadline<T>(parent: AbortSignal, milliseconds: number, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
  parent.throwIfAborted();
  const deadline = new AbortController();
  const signal = AbortSignal.any([parent, deadline.signal]);
  let onAbort: () => void = () => {};
  const interrupted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason instanceof Error ? signal.reason : new Error('Model request interrupted.'));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  const timer = setTimeout(() => deadline.abort(new ModelFailure('timeout')), milliseconds);
  timer.unref();
  try {
    // ADC or a transport can take time to acknowledge abort. Discard a response
    // that arrives after its deadline even when the remote operation continues.
    const result = await Promise.race([operation(signal), interrupted]);
    signal.throwIfAborted();
    return result;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

let sharedVertexClient: { key:string; client:VertexGenAI } | undefined;

function vertexModelClient() {
  const { project,location } = vertexSettings();
  const key = JSON.stringify([project,location,process.env.GOOGLE_APPLICATION_CREDENTIALS]);
  if (sharedVertexClient?.key !== key) {
    sharedVertexClient = { key,client:new VertexGenAI({ vertexai:true,project,location,apiVersion:'v1',httpOptions:googleHttpOptions }) };
  }
  return sharedVertexClient.client;
}

/** Share SDK authentication across runs. Model history and opaque signatures stay run-local. */
export class GeminiAgentModel implements AgentModel {
  private history:Content[] = [];
  private consumed=0;
  private nativeIds=new Map<string,string|undefined>();
  private previousReply:ModelReply|undefined;
  private client: Pick<GoogleGenAI,'models'>;
  constructor(readonly model:string,private readonly base:string,private readonly key:string,
    readonly provider:'gemini'|'vertex'='gemini',private readonly budget?:ModelBudget,
    client?:Pick<GoogleGenAI,'models'>,
    private readonly diagnostic?:(event:ModelDiagnostic)=>Promise<void>, private readonly timing?:(event:ModelTiming)=>void) {
    // SDK retries are disabled: the orchestrator reserves every billable attempt.
    this.client=client ?? (provider==='vertex' ? vertexModelClient()
      : new GoogleGenAI({apiKey:key,httpOptions:{...googleHttpOptions,baseUrl:new URL(base).origin},apiVersion:new URL(base).pathname.replace(/^\//,'')}));
  }

  private async measure<T>(phase:ModelTiming['phase'], attempt:number, operation:()=>Promise<T>):Promise<T> {
    if (!this.timing) return operation();
    const started=performance.now();
    let succeeded=false;
    try {
      const result=await operation();
      succeeded=true;
      return result;
    } finally {
      this.timing({phase,attempt,elapsed_ms:Math.round(performance.now()-started),succeeded});
    }
  }
  private functionResponsePart(message:ModelMessage) {
    const nativeId=this.nativeIds.get(message.callId??'');
    if(!message.name)throw new ModelFailure('malformed_call');
    // Gemini requires a JSON object (protobuf Struct). App tools can also return arrays or primitives.
    let payload:unknown;
    try { payload=JSON.parse(message.content); }
    catch { throw new ModelFailure('malformed_call'); }
    const response=payload!==null&&typeof payload==='object'&&!Array.isArray(payload)?payload:{result:payload};
    return {functionResponse:{name:message.name,...(nativeId?{id:nativeId}:{}),response:response as Record<string,unknown>}};
  }

  private appendMessages(messages:ModelMessage[],strict:boolean) {
    const next=messages.slice(this.consumed).filter(message=>message.role!=='system');
    const appended:Content[]=[];
    if(strict&&this.previousReply) {
      // The original model reply is already in history with all of its signatures.
      if(next[0]?.role==='assistant')next.shift();
      const calls=this.previousReply.calls;
      if(calls.length) {
        const results=next.splice(0,calls.length);
        if(results.length!==calls.length||calls.some((call,index)=>{
          const result=results[index]!;
          return result.role!=='tool'||result.callId!==call.id||result.name!==call.name;
        }))throw new ModelFailure('malformed_call');
        appended.push({role:'user',parts:results.map(message=>this.functionResponsePart(message))});
      }
    }
    for(const message of next) {
      if(message.role==='assistant'&&message.calls?.length) {
        if(strict)throw new ModelFailure('malformed_call');
        continue;
      }
      if(message.role==='tool') {
        if(strict)throw new ModelFailure('malformed_call');
        const part=this.functionResponsePart(message);
        const last=appended.at(-1);
        if(last?.role==='user'&&last.parts?.every(item=>item.functionResponse))last.parts.push(part);
        else appended.push({role:'user',parts:[part]});
      } else appended.push({role:message.role==='assistant'?'model':'user',parts:[{text:message.content}]});
    }
    if(strict&&(appended.at(-1)??this.history.at(-1))?.role!=='user')throw new ModelFailure('malformed_call');
    this.history.push(...appended);
    this.consumed=messages.length;
    this.previousReply=undefined;
  }

  private trimEarlierResults() {
    // Preserve call/result pairs, the most recent results and model signatures.
    // Earlier bulky tool results can be read again under current authority.
    let trimmed=false;
    for(const message of this.history.slice(0,-1)) {
      for(const part of message.parts??[]) {
        const response=part.functionResponse;
        if(response?.response&&JSON.stringify(response.response).length>1500) {
          response.response={omitted:true,instruction:'Earlier tool output omitted for space. Read the source again if required.'};
          trimmed=true;
        }
      }
    }
    return trimmed;
  }

  async complete(messages:ModelMessage[],tools:ToolDefinition[],signal:AbortSignal,choice?:ToolChoice,thinkingEffort:AgentThinkingEffort='medium'):Promise<ModelReply> {
    const policy = this.provider === 'vertex' ? vertexModelPolicy(this.model) : undefined;
    if (this.provider === 'vertex' && !policy) throw new Error('Cloud AI requires an approved Assistant model.');
    const strict = Boolean(policy && policy.transcript !== 'legacy');
    const high = thinkingEffort === 'high' ? policy?.high : undefined;
    const step = high ?? policy?.normal;
    this.appendMessages(messages,strict);
    const outputTokens = step?.outputTokens ?? 2500;
    const systemInstruction={parts:[{text:messages.filter(message=>message.role==='system').map(message=>message.content).join('\n')}]};
    const config:GenerateContentConfig={
      systemInstruction,
      maxOutputTokens:outputTokens,abortSignal:signal,
      automaticFunctionCalling:{disable:true},
      ...(step ? { thinkingConfig: { thinkingLevel: step.thinking } } : {}),
      ...(policy?.transcript === 'legacy' ? { candidateCount: 1 } : {}),
      ...(tools.length?{tools:[{functionDeclarations:tools.map(tool=>({name:tool.name,description:tool.description,
        parametersJsonSchema:tool.parameters}))}],
        toolConfig:{functionCallingConfig:choice?.required.length
          ? {mode:FunctionCallingConfigMode.ANY,allowedFunctionNames:choice.required}
          : {mode:FunctionCallingConfigMode.VALIDATED}}}:{}),
    };
    // Only provider requests are retried. No application tool is dispatched here.
    // Reserve every billable attempt, including failed/uncertain generations.
    let counted: { request:string; tokens:number } | undefined;
    let providerTimeouts=0;
    const completeStep = (stepSignal:AbortSignal) => pRetry(async attempt=>{
      try {
        stepSignal.throwIfAborted();
        const serializeRequest=()=>JSON.stringify({contents:this.history,config});
        let request=serializeRequest();
        if (Buffer.byteLength(request,'utf8')>180000) {
          if(!this.trimEarlierResults())throw new ModelFailure('too_large');
          request=serializeRequest();
          if(Buffer.byteLength(request,'utf8')>180000)throw new ModelFailure('too_large');
        }
        if(this.provider==='vertex') {
          assertAgentEnabled();
          const reserve=this.budget;
          if(!reserve)throw new Error('A durable cloud AI budget is required.');
          const countInput=()=>this.measure('count_tokens',attempt,()=>withProviderDeadline(stepSignal,vertexCountDeadlineMs,async phaseSignal=>{
            const count=await this.client.models.countTokens({model:this.model,contents:this.history,config:{abortSignal:phaseSignal,
              systemInstruction:config.systemInstruction!,...(config.tools?{tools:config.tools as Tool[]}:{})}});
            return z.number().int().nonnegative().parse(count.totalTokens);
          }));
          if (counted?.request!==request) {
            let tokens=await countInput();
            if(tokens>24000 && this.trimEarlierResults()) {
              request=serializeRequest();
              tokens=await countInput();
            }
            counted={request,tokens};
          }
          const inputTokens=counted.tokens;
          stepSignal.throwIfAborted();
          await this.measure('reserve_allowance',attempt,()=>reserve(inputTokens,outputTokens));
          stepSignal.throwIfAborted();
        }
        const generate=(phaseSignal:AbortSignal)=>this.client.models.generateContent({model:this.model,contents:this.history,config:{...config,abortSignal:phaseSignal}});
        const response=await this.measure('generate',attempt,()=>step
          ? withProviderDeadline(stepSignal,step.attemptMs,generate) : generate(stepSignal));
        stepSignal.throwIfAborted();
        if(Buffer.byteLength(JSON.stringify(response),'utf8')>256000)throw new ModelFailure('too_large');
        const candidate=response.candidates?.[0];
        const finish=String(candidate?.finishReason??'').replace(/^FINISH_REASON_/,'');
        if(response.promptFeedback?.blockReason || ['SAFETY','RECITATION','BLOCKLIST','PROHIBITED_CONTENT','SPII','IMAGE_PROHIBITED_CONTENT'].includes(finish)) throw new ModelFailure('blocked');
        if(finish==='MAX_TOKENS') throw new ModelFailure('output_limit');
        if(['MALFORMED_FUNCTION_CALL','UNEXPECTED_TOOL_CALL'].includes(finish)) throw new ModelFailure('malformed_call');
        if(finish!=='STOP'||!candidate?.content||!Array.isArray(candidate.content.parts))throw new ModelFailure('empty_response');
        const parts=candidate.content.parts;
        const functionParts=parts.filter(part=>part.functionCall);
        if (policy?.transcript === 'signed-with-native-ids'
          && (candidate.content.role !== 'model' || functionParts.some((part, index) => {
            const id = part.functionCall?.id;
            const signature = part.thoughtSignature;
            return typeof id !== 'string' || id.trim() === ''
              || (index === 0 ? typeof signature !== 'string' || signature.trim() === '' : signature !== undefined);
          }))) throw new ModelFailure('malformed_call');
        const calls=functionParts.map((part,index)=>{
          const call=part.functionCall!;const id=call.id??`call_${this.consumed}_${index}`;
          if(!tools.some(tool=>tool.name===call.name))throw new ModelFailure('malformed_call');
          try { return {id,name:call.name!,arguments:argumentsObject(call.args??{})}; }
          catch { throw new ModelFailure('malformed_call'); }
        });
        if(strict&&new Set(calls.map(call=>call.id)).size!==calls.length)throw new ModelFailure('malformed_call');
        const text=parts.filter(part=>typeof part.text==='string'&&!part.thought).map(part=>part.text).join('\n').slice(0,12000);
        if(!text.trim()&&!calls.length)throw new ModelFailure('empty_response');
        calls.forEach((call,index)=>this.nativeIds.set(call.id,functionParts[index]?.functionCall?.id));
        this.history.push(candidate.content); // preserve all native signatures exactly
        const reply={text,calls};
        if(strict)this.previousReply=reply;
        return reply;
      } catch(error) {
        stepSignal.throwIfAborted();
        if(error instanceof ApiError)throw new ModelFailure('http',error.status);
        if(error instanceof SyntaxError)throw new ModelFailure('invalid_json');
        if(error instanceof TypeError && /fetch|network/i.test(error.message))throw new ModelFailure('network');
        throw error;
      }
    },{
      // Escalation gets one generation attempt under the existing run budget.
      retries:high?0:2,minTimeout:1000,maxTimeout:2500,randomize:true,signal:stepSignal,
      shouldRetry:({error})=>error instanceof ModelFailure&&error.retryable&&providerTimeouts<2,
      onFailedAttempt:async({error,attemptNumber,retriesLeft})=>{
        stepSignal.throwIfAborted();
        if(!(error instanceof ModelFailure))return;
        if(error.code==='timeout')providerTimeouts++;
        const retrying=error.retryable&&retriesLeft>0&&providerTimeouts<2;
        await this.diagnostic?.({code:error.code,...(error.status?{status:error.status}:{}),attempt:attemptNumber,retrying});
        // Discard invalid candidate entirely; never execute partial tool arguments.
        if(retrying&&['malformed_call','output_limit','empty_response','invalid_json'].includes(error.code)) {
          const text='The previous generation could not be used. Answer concisely using only declared tools with valid required arguments. Do not invent data or repeat any school action.';
          // Keep strict function response batches intact on retries.
          if(strict)systemInstruction.parts[0]!.text+=`\n\n${text}`;
          else this.history.push({role:'user',parts:[{text}]});
        }
      },
    });
    return step ? withProviderDeadline(signal,step.stepMs,completeStep) : completeStep(signal);
  }
}
export function createAgentModel(budget?:ModelBudget, diagnostic?:(event:ModelDiagnostic)=>Promise<void>, timing?:(event:ModelTiming)=>void): AgentModel {
  const setting = agentSettings();
  if(setting.provider==='vertex') {
    if(!budget)throw new Error('A durable cloud AI budget is required.');
    return new GeminiAgentModel(setting.model,setting.base,'','vertex',budget,undefined,diagnostic,timing);
  }
  if(setting.provider!=='ollama'&&setting.provider!=='openai-compatible'&&!setting.key)throw new Error('The configured cloud model has no API key.');
  if(!setting.model)throw new Error('Choose an explicit AGENT_MODEL for the configured provider.');
  if (setting.provider === 'ollama') return new OllamaAgentModel(setting.model, setting.base);
  if (setting.provider === 'gemini') return new GeminiAgentModel(setting.model,setting.base,setting.key!,'gemini',undefined,undefined,diagnostic,timing);
  return new AiSdkAgentModel(setting.provider, setting.model, setting.base, setting.key, timing);
}

export async function modelAvailability() {
  const setting = agentSettings();
  try { assertAgentEnabled(); } catch { return {provider:setting.provider,model:setting.model,ready:false,local:setting.provider==='ollama'}; }
  if(setting.provider==='vertex') {
    try { await vertexModelClient().checkIdentity(AbortSignal.timeout(3000)); return {provider:'vertex',model:setting.model,ready:true,local:false}; }
    catch { return {provider:'vertex',model:setting.model,ready:false,local:false}; }
  }
  if (setting.provider !== 'ollama') return { provider: setting.provider, model: setting.model, ready: Boolean(setting.model) && (Boolean(setting.key) || setting.provider === 'openai-compatible'), local: false };
  try {
    const response = await fetch(`${setting.base.replace(/\/$/, '')}/api/tags`, { signal: AbortSignal.timeout(3000), redirect: 'error' });
    if (!response.ok) throw new Error('Unavailable');
    const body = await response.json() as { models?: { name: string }[] };
    return { provider: setting.provider, model: setting.model, ready: Boolean(body.models?.some(model => model.name === setting.model)), local: true };
  } catch { return { provider: setting.provider, model: setting.model, ready: false, local: true }; }
}
