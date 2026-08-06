/**
 * Provider-agnostic inference interface, defined at the consumer boundary.
 * Implementations: vertex-claude-client, vertex-gemini-client, ollama-inference-adapter.
 */

export interface InferenceRequest {
  prompt: string;
  /** Applied only where the provider supports it (Gemini, Ollama). The Claude client ignores it. */
  temperature?: number;
  maxTokens?: number;
}

export interface InferenceResponse {
  text: string;
  /** Real usage from the provider API when available; callers fall back to estimation. */
  inputTokens?: number;
  outputTokens?: number;
}

export interface InferenceClient {
  generate(req: InferenceRequest): Promise<InferenceResponse>;
}

export type InferenceErrorCode =
  | 'AUTH_ERROR'
  | 'MODEL_NOT_FOUND'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'PROVIDER_ERROR'
  | 'CONTENT_REFUSED'
  | 'EMPTY_RESPONSE'
  | 'INVALID_MODEL_ID'
  | 'MISSING_CONFIG'
  | 'NO_CHUNKS_RETRIEVED'
  | 'CONTEXT_LIMIT_EXCEEDED';

export class InferencePipelineError extends Error {
  constructor(
    message: string,
    public readonly code: InferenceErrorCode,
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'InferencePipelineError';
  }
}
