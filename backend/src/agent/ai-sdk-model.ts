import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { APICallError, generateText, jsonSchema, stepCountIs, type ModelMessage as SdkMessage } from 'ai';
import { z } from 'zod';
import { ModelFailure } from './model-errors.js';
import type { AgentModel, AgentThinkingEffort, ModelMessage, ModelReply, ModelTiming, ModelToolOptions, ToolChoice, ToolDefinition } from './providers.js';

type DirectProvider = 'openai' | 'anthropic' | 'openai-compatible';
const toolArguments = z.record(z.string(), z.unknown());

// Keep the same endpoint and response bounds as the native HTTP adapters.
const directFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, { ...init, redirect: 'error' });
  if (!response.ok) {
    await response.body?.cancel();
    throw new ModelFailure('http', response.status);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new ModelFailure('empty_response');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 256_000) {
        await reader.cancel();
        throw new ModelFailure('too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new Response(Buffer.concat(chunks), { status: response.status, headers: response.headers });
};

function directModel(provider: DirectProvider, name: string, base: string, apiKey?: string) {
  const settings = { baseURL: base.replace(/\/$/, ''), ...(apiKey ? { apiKey } : {}), fetch: directFetch };
  switch (provider) {
    case 'openai': return createOpenAI(settings).responses(name);
    case 'anthropic': return createAnthropic(settings).messages(name);
    case 'openai-compatible': return createOpenAICompatible({ ...settings, name: provider }).chatModel(name);
  }
}

function toSdkMessage(message: ModelMessage): SdkMessage {
  switch (message.role) {
    case 'system': return { role: 'system', content: message.content };
    case 'user': return { role: 'user', content: message.content };
    case 'assistant': {
      if (message.calls?.length) throw new ModelFailure('malformed_call');
      return { role: 'assistant', content: message.content };
    }
    case 'tool': {
      if (!message.callId || !message.name) throw new ModelFailure('malformed_call');
      return { role: 'tool', content: [{
        type: 'tool-result', toolCallId: message.callId, toolName: message.name,
        output: { type: 'text', value: message.content },
      }] };
    }
  }
}

function safeSdkFailure(error: unknown): ModelFailure {
  if (error instanceof ModelFailure) return error;
  if (error instanceof Error && error.cause instanceof ModelFailure) return error.cause;
  if (APICallError.isInstance(error)) {
    if (error.statusCode && error.statusCode >= 400) return new ModelFailure('http', error.statusCode);
    if (error.statusCode) return new ModelFailure('invalid_json');
  }
  return new ModelFailure('network');
}

function assertCompleteResponse(provider: DirectProvider, body: unknown) {
  const record = z.record(z.string(), z.unknown());
  switch (provider) {
    case 'openai': {
      const response = z.object({ status: z.string(), output: z.array(record), incomplete_details: record.nullish() }).safeParse(body);
      if (!response.success) throw new ModelFailure('invalid_json');
      const { status, output, incomplete_details } = response.data;
      if (incomplete_details?.reason === 'content_filter' || output.some(item => item.type === 'message'
        && Array.isArray(item.content) && item.content.some(part => record.safeParse(part).data?.type === 'refusal'))) throw new ModelFailure('blocked');
      if (incomplete_details?.reason === 'max_output_tokens') throw new ModelFailure('output_limit');
      if (status !== 'completed') throw new ModelFailure('empty_response');
      break;
    }
    case 'anthropic': {
      const response = z.object({ stop_reason: z.string() }).safeParse(body);
      if (!response.success) throw new ModelFailure('invalid_json');
      if (response.data.stop_reason === 'refusal') throw new ModelFailure('blocked');
      if (response.data.stop_reason === 'max_tokens') throw new ModelFailure('output_limit');
      if (!['end_turn', 'tool_use', 'stop_sequence'].includes(response.data.stop_reason)) throw new ModelFailure('empty_response');
      break;
    }
    case 'openai-compatible': {
      const response = z.object({ choices: z.array(z.object({ finish_reason: z.string(), message: record })).length(1) }).safeParse(body);
      const choice = response.data?.choices[0];
      if (!choice) throw new ModelFailure('invalid_json');
      if (choice.finish_reason === 'content_filter' || choice.message.refusal) throw new ModelFailure('blocked');
      if (choice.finish_reason === 'length') throw new ModelFailure('output_limit');
      if (choice.finish_reason !== 'stop' && choice.finish_reason !== 'tool_calls') throw new ModelFailure('empty_response');
      if (choice.message.tool_calls != null && !z.array(z.object({ id: z.string().min(1) })).safeParse(choice.message.tool_calls).success) {
        throw new ModelFailure('malformed_call');
      }
      break;
    }
  }
}

/** One model step per call. The caller alone executes and verifies application effects. */
export class AiSdkAgentModel implements AgentModel {
  private readonly client;
  private history: SdkMessage[] = [];
  private consumed = 0;
  private previous: ModelReply | undefined;

  constructor(readonly provider: DirectProvider, readonly model: string, base: string, key?: string,
    private readonly timing?: (event: ModelTiming) => void) {
    this.client = directModel(provider, model, base, key);
  }

  async complete(messages: ModelMessage[], definitions: ToolDefinition[], signal: AbortSignal, choice?: ToolChoice,
    _thinkingEffort?: AgentThinkingEffort, options?: ModelToolOptions): Promise<ModelReply> {
    signal.throwIfAborted();
    const next = messages.slice(this.consumed);
    const previousCalls = this.previous?.calls ?? [];
    const echo = next[0];
    if (this.previous && echo?.role === 'assistant') {
      if (echo.content !== this.previous.text || (echo.calls?.length ?? 0) !== previousCalls.length
        || previousCalls.some((call, index) => call.id !== echo.calls?.[index]?.id || call.name !== echo.calls[index]?.name)) {
        throw new ModelFailure('malformed_call');
      }
      next.shift();
    }
    if (previousCalls.some((call, index) => {
      const result = next[index];
      if (result?.role !== 'tool') return true;
      return result?.callId !== call.id || result.name !== call.name;
    }) || next.slice(previousCalls.length).some(message => message.role === 'tool')) throw new ModelFailure('malformed_call');
    const history = [...this.history, ...next.map(toSdkMessage)];

    const required = choice?.required ?? [];
    if (required.some(name => !definitions.some(tool => tool.name === name))) throw new ModelFailure('malformed_call');
    const parallelToolCalls = options?.allowParallelReads === true && !required.length;
    const tools = Object.fromEntries(definitions.filter(tool => !required.length || required.includes(tool.name)).map(tool => [tool.name, {
      description: tool.description,
      inputSchema: jsonSchema(tool.parameters),
      ...(this.provider === 'openai' ? { strict: false } : {}),
    }]));

    const started = performance.now();
    let succeeded = false;
    try {
      const result = await generateText({
        model: this.client,
        messages: history,
        allowSystemInMessages: true,
        tools,
        toolChoice: required.length === 1 ? { type: 'tool', toolName: required[0]! } : required.length ? 'required' : 'auto',
        stopWhen: stepCountIs(1),
        maxRetries: 0,
        include: { responseBody: true },
        abortSignal: signal,
        maxOutputTokens: this.provider === 'openai' ? 2500 : this.provider === 'anthropic' ? 2000 : 1400,
        ...(this.provider === 'openai-compatible' ? { temperature: 0 } : {}),
        providerOptions: {
          openai: { store: false, include: ['reasoning.encrypted_content'], parallelToolCalls, systemMessageMode: 'developer' },
          anthropic: { disableParallelToolUse: !parallelToolCalls },
          openaiCompatible: { parallel_tool_calls: parallelToolCalls },
        },
      });
      signal.throwIfAborted();
      assertCompleteResponse(this.provider, result.response.body);
      if (result.finishReason === 'length') throw new ModelFailure('output_limit');
      if (result.finishReason === 'content-filter') throw new ModelFailure('blocked');
      if (result.finishReason !== 'stop' && result.finishReason !== 'tool-calls') throw new ModelFailure('empty_response');

      const callIds = new Set<string>();
      const calls = result.toolCalls.map(call => {
        if (call.invalid || call.providerExecuted || !call.toolCallId || callIds.has(call.toolCallId)
          || !Object.hasOwn(tools, call.toolName)) throw new ModelFailure('malformed_call');
        const args = toolArguments.safeParse(call.input);
        if (!args.success) throw new ModelFailure('malformed_call');
        callIds.add(call.toolCallId);
        return { id: call.toolCallId, name: call.toolName, arguments: args.data };
      });
      if (result.finishReason === 'tool-calls' && !calls.length) throw new ModelFailure('malformed_call');

      const reply = { text: result.text.slice(0, 12_000), calls };
      // Response messages retain opaque provider thinking/signatures. Only the
      // normalized reply leaves this model instance for application dispatch.
      this.history = [...history, ...result.response.messages];
      this.consumed = messages.length;
      this.previous = reply;
      succeeded = true;
      return reply;
    } catch (error) {
      signal.throwIfAborted();
      throw safeSdkFailure(error);
    } finally {
      this.timing?.({ phase: 'generate', attempt: 1, elapsed_ms: Math.round(performance.now() - started), succeeded });
    }
  }
}
