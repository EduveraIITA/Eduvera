import { ThinkingLevel } from '@google/genai';

export const VERTEX_CAMPUS_SCENE_MODEL = 'gemini-3.1-flash-lite';

type ReasoningStep = {
  thinking: ThinkingLevel;
  outputTokens: number;
  attemptMs: number;
  stepMs: number;
};

type VertexModelPolicy = {
  normal: ReasoningStep;
  high?: ReasoningStep;
  transcript: 'legacy' | 'signed' | 'signed-with-native-ids';
  inputMicrosPerToken: number;
  outputMicrosPerToken: number;
};

const standardChatReserve = {
  // Round up the $1.50/M input and $7.50/M output rates and reserve double
  // the output ceiling for reasoning and any additional billed generation.
  inputMicrosPerToken: 2,
  outputMicrosPerToken: 16,
};
const standardChatStep = { outputTokens: 4096, attemptMs: 16_000, stepMs: 36_000 };
const highStep = { thinking: ThinkingLevel.HIGH, outputTokens: 8192, attemptMs: 24_000, stepMs: 30_000 };

const vertexModels: Readonly<Record<string, VertexModelPolicy>> = {
  'gemini-4-hydrogen': {
    ...standardChatReserve,
    normal: { ...standardChatStep, thinking: ThinkingLevel.LOW },
    high: highStep,
    transcript: 'signed-with-native-ids',
  },
  'gemini-3.8-flash': {
    ...standardChatReserve,
    normal: { ...standardChatStep, thinking: ThinkingLevel.MEDIUM },
    high: highStep,
    transcript: 'signed',
  },
  [VERTEX_CAMPUS_SCENE_MODEL]: {
    normal: { thinking: ThinkingLevel.LOW, outputTokens: 2048, attemptMs: 12_000, stepMs: 28_000 },
    transcript: 'legacy',
    inputMicrosPerToken: 1,
    outputMicrosPerToken: 5,
  },
};

export function vertexModelPolicy(model: string | undefined): VertexModelPolicy | undefined {
  return model && Object.hasOwn(vertexModels, model) ? vertexModels[model] : undefined;
}

export function isVertexOutputEnvelope(outputTokens: number): boolean {
  return Object.values(vertexModels).some(policy => outputTokens === policy.normal.outputTokens || outputTokens === policy.high?.outputTokens);
}
