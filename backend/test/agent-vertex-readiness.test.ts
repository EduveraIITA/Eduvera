import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as GoogleGenAi from '@google/genai';
import { createAgentModel, modelAvailability } from '../src/agent/providers.js';

const sdk = vi.hoisted(() => ({
  create: vi.fn(),
  getAuthHeaders: vi.fn(),
  countTokens: vi.fn(),
  generateContent: vi.fn(),
}));

vi.mock('@google/genai', async importOriginal => ({
  ...await importOriginal<typeof GoogleGenAi>(),
  GoogleGenAI: class {
    protected readonly apiClient = { getAuthHeaders: () => sdk.getAuthHeaders(this) };
    readonly models = {
      countTokens: (input: unknown) => sdk.countTokens(this, input),
      generateContent: (input: unknown) => sdk.generateContent(this, input),
    };
    constructor(options: unknown) {
      sdk.create(this, options);
    }
  },
}));

describe('Vertex readiness and shared ADC client', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('AGENT_PROVIDER', 'vertex');
    vi.stubEnv('AGENT_MODEL', 'gemini-3.1-flash-lite');
    vi.stubEnv('AGENT_GOOGLE_LOCATION', 'global');
    vi.stubEnv('AGENT_ENABLED', 'true');
    vi.stubEnv('AGENT_ENABLED_UNTIL', new Date(Date.now() + 60_000).toISOString());
    vi.stubEnv('AGENT_BASE_URL', undefined);
    vi.stubEnv('AGENT_API_KEY', undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('checks identity without inference and reuses the SDK client for an admitted model call', async () => {
    vi.stubEnv('AGENT_GOOGLE_PROJECT', 'vertex-reuse-fixture');
    sdk.getAuthHeaders.mockResolvedValue(new Headers({ authorization: 'Bearer adc-fixture' }));
    sdk.countTokens.mockResolvedValue({ totalTokens: 123 });
    sdk.generateContent.mockResolvedValue({ candidates: [{
      finishReason: 'STOP', content: { role: 'model', parts: [{ text: 'Fixture answer' }] },
    }] });

    await expect(modelAvailability()).resolves.toEqual({
      provider: 'vertex', model: 'gemini-3.1-flash-lite', ready: true, local: false,
    });
    expect(sdk.countTokens).not.toHaveBeenCalled();
    expect(sdk.generateContent).not.toHaveBeenCalled();
    expect(sdk.create).toHaveBeenCalledTimes(1);
    const instance = sdk.create.mock.calls[0]![0];
    expect(sdk.getAuthHeaders).toHaveBeenCalledWith(instance);

    const reserve = vi.fn(async () => {});
    const model = createAgentModel(reserve);
    await expect(model.complete([{ role: 'user', content: 'Fixture question' }], [], new AbortController().signal))
      .resolves.toEqual({ text: 'Fixture answer', calls: [] });
    expect(sdk.create).toHaveBeenCalledTimes(1);
    expect(sdk.countTokens).toHaveBeenCalledWith(instance, expect.any(Object));
    expect(sdk.generateContent).toHaveBeenCalledWith(instance, expect.any(Object));
    expect(reserve).toHaveBeenCalledWith(123, 2048);
    expect(sdk.countTokens.mock.invocationCallOrder[0]!).toBeLessThan(reserve.mock.invocationCallOrder[0]!);
    expect(reserve.mock.invocationCallOrder[0]!).toBeLessThan(sdk.generateContent.mock.invocationCallOrder[0]!);
  });

  it('finishes readiness at the deadline even while SDK credential refresh is unresolved', async () => {
    vi.stubEnv('AGENT_GOOGLE_PROJECT', 'vertex-deadline-fixture');
    sdk.getAuthHeaders.mockReturnValue(new Promise<Headers>(() => {}));
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);

    const available = modelAvailability();
    expect(timeout).toHaveBeenCalledWith(3000);
    expect(sdk.getAuthHeaders).toHaveBeenCalledOnce();
    deadline.abort();

    await expect(available).resolves.toEqual({
      provider: 'vertex', model: 'gemini-3.1-flash-lite', ready: false, local: false,
    });
    expect(sdk.countTokens).not.toHaveBeenCalled();
    expect(sdk.generateContent).not.toHaveBeenCalled();
  });

  it('rejects missing ADC authorization and uses a new SDK client when the credential source changes', async () => {
    vi.stubEnv('AGENT_GOOGLE_PROJECT', 'vertex-credential-fixture');
    vi.stubEnv('GOOGLE_APPLICATION_CREDENTIALS', '/fixture/first-credential');
    sdk.getAuthHeaders.mockResolvedValueOnce(new Headers())
      .mockResolvedValueOnce(new Headers({ authorization: 'Bearer second-adc-fixture' }));

    await expect(modelAvailability()).resolves.toMatchObject({ ready: false });
    vi.stubEnv('GOOGLE_APPLICATION_CREDENTIALS', '/fixture/second-credential');
    await expect(modelAvailability()).resolves.toMatchObject({ ready: true });
    expect(sdk.create).toHaveBeenCalledTimes(2);
    expect(sdk.getAuthHeaders.mock.calls[0]![0]).not.toBe(sdk.getAuthHeaders.mock.calls[1]![0]);
  });
});
