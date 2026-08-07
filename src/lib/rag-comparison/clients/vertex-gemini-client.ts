import { GoogleGenAI } from '@google/genai';
import { InferenceClient, InferenceRequest, InferenceResponse, InferencePipelineError } from './inference-client';

const DEFAULT_MAX_TOKENS = 4096;

export interface VertexGeminiConfig {
  project: string;
  location: string;
  model: string;
}

/** Gemini on Vertex AI via the official @google/genai SDK in Vertex mode (ADC auth). */
export class VertexGeminiClient implements InferenceClient {
  private readonly ai: GoogleGenAI;
  private readonly model: string;

  constructor(cfg: VertexGeminiConfig) {
    this.ai = new GoogleGenAI({ vertexai: true, project: cfg.project, location: cfg.location });
    this.model = cfg.model;
  }

  async generate(req: InferenceRequest): Promise<InferenceResponse> {
    try {
      const response = await this.ai.models.generateContent({
        model: this.model,
        contents: req.prompt,
        config: {
          temperature: req.temperature,
          maxOutputTokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
        },
      });

      const finishReason = response.candidates?.[0]?.finishReason;
      const blockReason = (response as { promptFeedback?: { blockReason?: string } }).promptFeedback?.blockReason;
      if (finishReason === 'SAFETY' || blockReason) {
        throw new InferencePipelineError(
          `gemini declined the request (finishReason: ${finishReason ?? 'n/a'}, blockReason: ${blockReason ?? 'n/a'}) for model ${this.model}`,
          'CONTENT_REFUSED',
          { model: this.model, finishReason, blockReason }
        );
      }

      const text = response.text ?? '';
      if (!text.trim()) {
        throw new InferencePipelineError(
          `gemini returned no text for model ${this.model} (finishReason: ${finishReason ?? 'unknown'})`,
          'EMPTY_RESPONSE',
          { model: this.model, finishReason }
        );
      }

      return {
        text,
        inputTokens: response.usageMetadata?.promptTokenCount,
        outputTokens: response.usageMetadata?.candidatesTokenCount,
      };
    } catch (error) {
      throw mapGeminiError(error, this.model);
    }
  }
}

function mapGeminiError(error: unknown, model: string): InferencePipelineError {
  if (error instanceof InferencePipelineError) return error;
  const status =
    (error as { status?: number }).status ??
    (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : undefined);
  const message = error instanceof Error ? error.message : 'unknown error';

  if (status === 401 || status === 403) {
    return new InferencePipelineError(
      `vertex gemini auth/permission denied for ${model} — run \`gcloud auth application-default login\`, then check GOOGLE_CLOUD_PROJECT, GEMINI_VERTEX_LOCATION and Vertex AI API enablement`,
      'AUTH_ERROR',
      { model, status }
    );
  }
  if (status === 404) {
    return new InferencePipelineError(
      `gemini model ${model} not found in the configured location — check the model id and GEMINI_VERTEX_LOCATION (try "global")`,
      'MODEL_NOT_FOUND',
      { model, status }
    );
  }
  if (status === 429) {
    return new InferencePipelineError(`vertex gemini rate limited for ${model}`, 'RATE_LIMITED', { model, status });
  }
  return new InferencePipelineError(`vertex gemini request failed for ${model}: ${message}`, 'PROVIDER_ERROR', {
    model,
    status,
  });
}
