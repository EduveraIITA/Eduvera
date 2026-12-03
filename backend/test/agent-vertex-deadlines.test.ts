import type { GenerateContentResponse, GoogleGenAI } from '@google/genai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeminiAgentModel } from '../src/agent/providers.js';

const answer = { candidates: [{ finishReason:'STOP', content:{ role:'model', parts:[{ text:'Verified answer' }] } }] } as GenerateContentResponse;
const request = [{ role:'user' as const, content:'Check the requested information' }];
const stalled = <T>() => new Promise<T>(() => {});

function fixture(count = vi.fn().mockResolvedValue({ totalTokens:123 }), generate = vi.fn().mockResolvedValue(answer),
  reserve = vi.fn().mockResolvedValue(undefined)) {
  const diagnostics = vi.fn().mockResolvedValue(undefined);
  const sdk = { models:{ countTokens:count, generateContent:generate } } as unknown as Pick<GoogleGenAI, 'models'>;
  const provider = new GeminiAgentModel('gemini-3.1-flash-lite', 'https://fixture.test', '', 'vertex', reserve, sdk, diagnostics);
  const controller = new AbortController();
  return { complete:()=>provider.complete(request, [], controller.signal), count, generate, reserve, diagnostics, controller };
}

describe('Vertex Assistant phase deadlines', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('AGENT_PROVIDER', 'vertex');
    vi.stubEnv('AGENT_ENABLED', 'true');
    vi.stubEnv('AGENT_ENABLED_UNTIL', new Date(Date.now()+86_400_000).toISOString());
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('retries a stalled exact count and reserves only after the completed count', async () => {
    const count = vi.fn().mockImplementationOnce(stalled).mockResolvedValueOnce({ totalTokens:125 });
    const f = fixture(count);
    const result = f.complete();

    await vi.advanceTimersByTimeAsync(4_000);
    expect(count.mock.calls[0]![0].config.abortSignal.aborted).toBe(true);
    expect(f.reserve).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_100);

    await expect(result).resolves.toEqual({ text:'Verified answer', calls:[] });
    expect(count).toHaveBeenCalledTimes(2);
    expect(f.reserve.mock.calls).toEqual([[125,2048]]);
    expect(f.generate).toHaveBeenCalledOnce();
    expect(f.diagnostics).toHaveBeenCalledWith({ code:'timeout', attempt:1, retrying:true });
  });

  it('returns an honest timeout after two stalled counts without a billable generation', async () => {
    const f = fixture(vi.fn().mockImplementation(stalled));
    const checked = expect(f.complete()).rejects.toMatchObject({ code:'timeout' });

    await vi.advanceTimersByTimeAsync(10_000);
    await checked;
    expect(f.count).toHaveBeenCalledTimes(2);
    expect(f.reserve).not.toHaveBeenCalled();
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.diagnostics.mock.calls).toEqual([
      [{ code:'timeout', attempt:1, retrying:true }],
      [{ code:'timeout', attempt:2, retrying:false }],
    ]);
  });

  it('discards a late generation and re-reserves for the retry using the same exact count', async () => {
    let settleFirst: (response: GenerateContentResponse) => void = () => {};
    const generate = vi.fn().mockImplementationOnce(() => new Promise<GenerateContentResponse>(resolve => { settleFirst=resolve; }))
      .mockResolvedValueOnce(answer);
    const f = fixture(undefined, generate);
    const result = f.complete();

    await vi.advanceTimersByTimeAsync(12_000);
    expect(generate.mock.calls[0]![0].config.abortSignal.aborted).toBe(true);
    settleFirst({ candidates:[{ finishReason:'STOP', content:{ role:'model', parts:[{ text:'Late reply' }] } }] } as GenerateContentResponse);
    await vi.advanceTimersByTimeAsync(2_100);

    await expect(result).resolves.toMatchObject({ text:'Verified answer' });
    expect(f.count).toHaveBeenCalledOnce();
    expect(f.reserve.mock.calls).toEqual([[123,2048],[123,2048]]);
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('ends the step when allowance admission stalls and prevents a later provider dispatch', async () => {
    let release: () => void = () => {};
    const reserve = vi.fn(() => new Promise<void>(resolve => { release=resolve; }));
    const f = fixture(undefined, undefined, reserve);
    const checked = expect(f.complete()).rejects.toMatchObject({ code:'timeout' });

    await vi.advanceTimersByTimeAsync(28_000);
    await checked;
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(reserve).toHaveBeenCalledOnce();
    expect(f.generate).not.toHaveBeenCalled();
  });

  it('honours user Stop during generation without retrying', async () => {
    const f = fixture(undefined, vi.fn().mockImplementation(stalled));
    const reason = new Error('Stopped by user');
    const checked = expect(f.complete()).rejects.toBe(reason);

    await vi.advanceTimersByTimeAsync(0);
    f.controller.abort(reason);
    await checked;
    expect(f.generate.mock.calls[0]![0].config.abortSignal.aborted).toBe(true);
    expect(f.generate).toHaveBeenCalledOnce();
    expect(f.reserve).toHaveBeenCalledOnce();
    expect(f.diagnostics).not.toHaveBeenCalled();
  });
});
