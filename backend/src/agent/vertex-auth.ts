import { GoogleGenAI } from '@google/genai';
import { ModelFailure } from './model-errors.js';

export class VertexGenAI extends GoogleGenAI {
  async checkIdentity(signal: AbortSignal) {
    signal.throwIfAborted();
    let removeAbortListener = () => {};
    const deadline = new Promise<never>((_, reject) => {
      const abort = () => reject(new ModelFailure('identity'));
      signal.addEventListener('abort', abort, { once: true });
      removeAbortListener = () => signal.removeEventListener('abort', abort);
    });
    try {
      // The SDK owns ADC refresh. Bound the readiness wait even when ADC keeps refreshing.
      const headers = await Promise.race([this.apiClient.getAuthHeaders(), deadline]);
      signal.throwIfAborted();
      if (!/^Bearer \S/i.test(headers.get('authorization') ?? '')) throw new ModelFailure('identity');
    } finally {
      removeAbortListener();
    }
  }
}

export const VERTEX_ASSISTANT_MODEL = 'gemini-3.8-flash';
const VERTEX_CAMPUS_SCENE_MODEL = 'gemini-3.1-flash-lite';

function vertexConnection() {
  const project = process.env.AGENT_GOOGLE_PROJECT;
  const location = process.env.AGENT_GOOGLE_LOCATION ?? 'global';
  if (!project || !/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(project) || location !== 'global') {
    throw new Error('Cloud AI requires the approved project and global region.');
  }
  if (process.env.AGENT_BASE_URL || process.env.AGENT_API_KEY) throw new Error('Vertex AI uses its service identity, not a custom endpoint or API key.');
  return { project, location, base: `https://aiplatform.googleapis.com/v1/projects/${project}/locations/${location}/publishers/google` };
}

export function vertexSettings() {
  const model = process.env.AGENT_MODEL;
  if (model !== VERTEX_ASSISTANT_MODEL && model !== VERTEX_CAMPUS_SCENE_MODEL) {
    throw new Error('Cloud AI requires an approved Assistant model.');
  }
  return { ...vertexConnection(), model };
}

export function campusSceneVertexSettings() {
  return { ...vertexConnection(), model: VERTEX_CAMPUS_SCENE_MODEL };
}
