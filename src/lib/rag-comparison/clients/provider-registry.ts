import {
  parseQualifiedModelId,
  getInferenceModelConfig,
  InferenceModelConfig,
  QualifiedModel,
} from '@/lib/constants/inference-models';
import { InferenceClient, InferenceErrorCode, InferencePipelineError } from './inference-client';
import { VertexClaudeClient } from './vertex-claude-client';
import { VertexGeminiClient } from './vertex-gemini-client';
import { OllamaInferenceAdapter } from './ollama-inference-adapter';
import { OllamaClient } from './ollama-client';
import { VERTEX_CONFIG, OLLAMA_CONFIG } from '@/lib/env';

const clientCache = new Map<string, InferenceClient>();

export function resetInferenceClientCache(): void {
  clientCache.clear();
}

export function resolveInferenceClient(qualifiedId: string): {
  client: InferenceClient;
  parsed: QualifiedModel;
  config: InferenceModelConfig;
} {
  let parsed: QualifiedModel;
  try {
    parsed = parseQualifiedModelId(qualifiedId);
  } catch (error) {
    throw new InferencePipelineError(
      error instanceof Error ? error.message : `invalid qualified model id "${qualifiedId}"`,
      'INVALID_MODEL_ID',
      { qualifiedId }
    );
  }

  const config = getInferenceModelConfig(qualifiedId);
  if (!config || ((parsed.provider === 'claude' || parsed.provider === 'gemini') && config.provider !== parsed.provider)) {
    throw new InferencePipelineError(
      `model ${qualifiedId} is not in the inference catalog — add it to src/lib/constants/inference-models.ts`,
      'MODEL_NOT_FOUND',
      { qualifiedId }
    );
  }

  const cached = clientCache.get(qualifiedId);
  if (cached) return { client: cached, parsed, config };

  const client = createClient(parsed, qualifiedId);
  clientCache.set(qualifiedId, client);
  return { client, parsed, config };
}

function createClient(parsed: QualifiedModel, qualifiedId: string): InferenceClient {
  if (parsed.provider === 'claude') {
    requireVertexProject(qualifiedId);
    return new VertexClaudeClient({
      projectId: VERTEX_CONFIG.project,
      region: VERTEX_CONFIG.claudeRegion,
      model: parsed.modelId,
    });
  }
  if (parsed.provider === 'gemini') {
    requireVertexProject(qualifiedId);
    return new VertexGeminiClient({
      project: VERTEX_CONFIG.project,
      location: VERTEX_CONFIG.geminiLocation,
      model: parsed.modelId,
    });
  }
  if (!OLLAMA_CONFIG.baseUrl) {
    throw new InferencePipelineError(
      `OLLAMA_BASE_URL is not configured but ${qualifiedId} was selected`,
      'MISSING_CONFIG',
      { qualifiedId }
    );
  }
  return new OllamaInferenceAdapter(
    new OllamaClient({ baseUrl: OLLAMA_CONFIG.baseUrl, timeout: OLLAMA_CONFIG.timeout }),
    parsed.modelId
  );
}

function requireVertexProject(qualifiedId: string): void {
  if (!VERTEX_CONFIG.project) {
    throw new InferencePipelineError(
      `GOOGLE_CLOUD_PROJECT is not configured but ${qualifiedId} was selected`,
      'MISSING_CONFIG',
      { qualifiedId }
    );
  }
}

const HEALTH_PROMPT = 'Reply with the single word OK.';

export async function checkInferenceHealth(
  qualifiedId: string
): Promise<{ ok: true } | { ok: false; code: InferenceErrorCode; message: string }> {
  try {
    const { client } = resolveInferenceClient(qualifiedId);
    await client.generate({ prompt: HEALTH_PROMPT, maxTokens: 8 });
    return { ok: true };
  } catch (error) {
    if (error instanceof InferencePipelineError) {
      return { ok: false, code: error.code, message: error.message };
    }
    return { ok: false, code: 'PROVIDER_ERROR', message: error instanceof Error ? error.message : 'unknown error' };
  }
}
