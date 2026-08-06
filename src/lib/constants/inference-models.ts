/**
 * Inference model catalog: Vertex AI Claude, Vertex AI Gemini, local Ollama.
 *
 * Pricing/context values verified against official sources on 2026-08-06.
 * Claude: rates are Anthropic first-party per-1M-token rates
 * (https://platform.claude.com/docs/en/pricing); Claude on Vertex is billed
 * through GCP — cross-check on
 * https://cloud.google.com/vertex-ai/generative-ai/pricing#claude-models.
 * Gemini: https://cloud.google.com/vertex-ai/generative-ai/pricing (global endpoint rates).
 */

import { getOllamaModelConfig } from '@/lib/constants/ollama-models';

export type InferenceProvider = 'claude' | 'gemini' | 'ollama';

export interface QualifiedModel {
  provider: InferenceProvider;
  modelId: string;
}

export interface InferencePricing {
  /** USD per 1M input tokens */
  input: number;
  /** USD per 1M output tokens */
  output: number;
  /** Long-context tier, applied when inputTokens >= threshold */
  longContext?: { threshold: number; input: number; output: number };
  sourceUrl: string;
  lastVerified: string;
  note?: string;
}

export interface InferenceModelConfig {
  name: string;
  provider: InferenceProvider;
  contextWindow: number;
  maxOutput: number;
  pricing: InferencePricing;
}

export const QUALIFIED_MODEL_ID_REGEX = /^(claude|gemini|ollama):[a-zA-Z0-9][a-zA-Z0-9.:_-]*$/;

export const DEFAULT_MODEL_A = 'claude:claude-opus-5';
export const DEFAULT_MODEL_B = 'gemini:gemini-3.1-pro';

const CLAUDE_PRICING_SOURCE = 'https://platform.claude.com/docs/en/pricing';
const GEMINI_PRICING_SOURCE = 'https://cloud.google.com/vertex-ai/generative-ai/pricing';
const VERIFIED = '2026-08-06';

export const CLAUDE_VERTEX_MODELS: Record<string, InferenceModelConfig> = {
  'claude-opus-5': {
    name: 'Claude Opus 5',
    provider: 'claude',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    pricing: { input: 5.0, output: 25.0, sourceUrl: CLAUDE_PRICING_SOURCE, lastVerified: VERIFIED },
  },
  'claude-sonnet-5': {
    name: 'Claude Sonnet 5',
    provider: 'claude',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    pricing: {
      input: 3.0,
      output: 15.0,
      sourceUrl: CLAUDE_PRICING_SOURCE,
      lastVerified: VERIFIED,
      note: 'Intro pricing $2/$10 per 1M through 2026-08-31; standard rates used here.',
    },
  },
  'claude-haiku-4-5': {
    name: 'Claude Haiku 4.5',
    provider: 'claude',
    contextWindow: 200_000,
    maxOutput: 64_000,
    pricing: { input: 1.0, output: 5.0, sourceUrl: CLAUDE_PRICING_SOURCE, lastVerified: VERIFIED },
  },
};

export const GEMINI_VERTEX_MODELS: Record<string, InferenceModelConfig> = {
  'gemini-3.1-pro': {
    name: 'Gemini 3.1 Pro',
    provider: 'gemini',
    // 1M per Gemini Pro family; pricing page confirms the 200K tier boundary.
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    pricing: {
      input: 2.0,
      output: 12.0,
      longContext: { threshold: 200_000, input: 4.0, output: 18.0 },
      sourceUrl: GEMINI_PRICING_SOURCE,
      lastVerified: VERIFIED,
    },
  },
  'gemini-3.6-flash': {
    name: 'Gemini 3.6 Flash',
    provider: 'gemini',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    pricing: { input: 1.5, output: 7.5, sourceUrl: GEMINI_PRICING_SOURCE, lastVerified: VERIFIED },
  },
  'gemini-2.5-pro': {
    name: 'Gemini 2.5 Pro',
    provider: 'gemini',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    pricing: {
      input: 1.25,
      output: 10.0,
      longContext: { threshold: 200_000, input: 2.5, output: 15.0 },
      sourceUrl: GEMINI_PRICING_SOURCE,
      lastVerified: VERIFIED,
    },
  },
  'gemini-2.5-flash': {
    name: 'Gemini 2.5 Flash',
    provider: 'gemini',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    pricing: { input: 0.3, output: 2.5, sourceUrl: GEMINI_PRICING_SOURCE, lastVerified: VERIFIED },
  },
};

export function parseQualifiedModelId(qualifiedId: string): QualifiedModel {
  const match = QUALIFIED_MODEL_ID_REGEX.exec(qualifiedId);
  if (!match) {
    throw new Error(
      `invalid qualified model id "${qualifiedId}" — expected provider:modelId with provider one of claude|gemini|ollama`
    );
  }
  const provider = match[1] as InferenceProvider;
  return { provider, modelId: qualifiedId.slice(provider.length + 1) };
}

const OLLAMA_PRICING: InferencePricing = {
  input: 0,
  output: 0,
  sourceUrl: 'https://ollama.ai/',
  lastVerified: VERIFIED,
  note: 'Local inference — no per-token cost.',
};

export function getInferenceModelConfig(qualifiedId: string): InferenceModelConfig | undefined {
  let parsed: QualifiedModel;
  try {
    parsed = parseQualifiedModelId(qualifiedId);
  } catch {
    return undefined;
  }
  if (parsed.provider === 'claude') return CLAUDE_VERTEX_MODELS[parsed.modelId];
  if (parsed.provider === 'gemini') return GEMINI_VERTEX_MODELS[parsed.modelId];
  const ollamaConfig = getOllamaModelConfig(parsed.modelId);
  return {
    name: parsed.modelId,
    provider: 'ollama',
    contextWindow: ollamaConfig?.contextWindow || 128_000,
    maxOutput: ollamaConfig?.contextWindow || 128_000,
    pricing: OLLAMA_PRICING,
  };
}

export function getInferencePricing(qualifiedId: string): InferencePricing | undefined {
  return getInferenceModelConfig(qualifiedId)?.pricing;
}

export function getEffectiveInferencePricing(
  qualifiedId: string,
  inputTokens: number
): { pricing: InferencePricing | undefined; isLongContext: boolean; threshold?: number } {
  const pricing = getInferencePricing(qualifiedId);
  if (!pricing) return { pricing: undefined, isLongContext: false };
  if (pricing.longContext && inputTokens >= pricing.longContext.threshold) {
    return {
      pricing: { ...pricing, input: pricing.longContext.input, output: pricing.longContext.output },
      isLongContext: true,
      threshold: pricing.longContext.threshold,
    };
  }
  return { pricing, isLongContext: false, threshold: pricing.longContext?.threshold };
}

export function getInferenceContextWindow(qualifiedId: string): number {
  return getInferenceModelConfig(qualifiedId)?.contextWindow || 128_000;
}

export function calculateInferenceCost(
  qualifiedId: string,
  inputTokens: number,
  outputTokens: number
): number {
  const { pricing } = getEffectiveInferencePricing(qualifiedId, inputTokens);
  if (!pricing) return 0;
  return (inputTokens / 1_000_000) * pricing.input + (outputTokens / 1_000_000) * pricing.output;
}

export function formatModelDisplayName(qualifiedId: string): string {
  const config = getInferenceModelConfig(qualifiedId);
  if (config && config.provider !== 'ollama') return config.name;
  try {
    return parseQualifiedModelId(qualifiedId).modelId;
  } catch {
    return qualifiedId;
  }
}
