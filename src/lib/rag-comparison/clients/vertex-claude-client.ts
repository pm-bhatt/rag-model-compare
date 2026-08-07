import { AnthropicVertex } from '@anthropic-ai/vertex-sdk';
import Anthropic from '@anthropic-ai/sdk';
import { InferenceClient, InferenceRequest, InferenceResponse, InferencePipelineError } from './inference-client';

const DEFAULT_MAX_TOKENS = 4096;

export interface VertexClaudeConfig {
  projectId: string;
  region: string;
  model: string;
}

/**
 * Claude on Vertex AI via the official Anthropic Vertex SDK (ADC auth).
 * Current-generation Claude models reject temperature/top_p/top_k/thinking,
 * so this client sends none of them (InferenceRequest.temperature is ignored).
 */
export class VertexClaudeClient implements InferenceClient {
  private readonly client: AnthropicVertex;
  private readonly model: string;

  constructor(cfg: VertexClaudeConfig) {
    this.client = new AnthropicVertex({ projectId: cfg.projectId, region: cfg.region });
    this.model = cfg.model;
  }

  async generate(req: InferenceRequest): Promise<InferenceResponse> {
    try {
      const message = await this.client.messages.create({
        model: this.model,
        max_tokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
        messages: [{ role: 'user', content: req.prompt }],
      });

      if (message.stop_reason === 'refusal') {
        throw new InferencePipelineError(
          `claude declined the request (safety classifier) for model ${this.model}`,
          'CONTENT_REFUSED',
          { model: this.model }
        );
      }

      const text = message.content
        .filter((block): block is { type: 'text'; text: string } & typeof block => block.type === 'text')
        .map((block) => block.text)
        .join('');

      if (!text.trim()) {
        throw new InferencePipelineError(
          `claude returned no text content for model ${this.model} (stop_reason: ${message.stop_reason})`,
          'EMPTY_RESPONSE',
          { model: this.model, stopReason: message.stop_reason }
        );
      }

      return {
        text,
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
      };
    } catch (error) {
      throw mapClaudeError(error, this.model);
    }
  }
}

function mapClaudeError(error: unknown, model: string): InferencePipelineError {
  if (error instanceof InferencePipelineError) return error;
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new InferencePipelineError(
      `vertex claude auth/permission denied for ${model} — run \`gcloud auth application-default login\`, then check GOOGLE_CLOUD_PROJECT, CLAUDE_VERTEX_REGION and Model Garden enablement`,
      'AUTH_ERROR',
      { model, status: error.status }
    );
  }
  if (error instanceof Anthropic.NotFoundError) {
    return new InferencePipelineError(
      `claude model ${model} not found on Vertex in the configured region — check the model id and CLAUDE_VERTEX_REGION (try "global")`,
      'MODEL_NOT_FOUND',
      { model, status: error.status }
    );
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new InferencePipelineError(`vertex claude rate limited for ${model}`, 'RATE_LIMITED', {
      model,
      status: error.status,
    });
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new InferencePipelineError(
      `vertex claude connection failed for ${model}: ${error.message}`,
      'TIMEOUT',
      { model }
    );
  }
  if (error instanceof Anthropic.APIError) {
    return new InferencePipelineError(
      `vertex claude request failed for ${model}: ${error.message}`,
      'PROVIDER_ERROR',
      { model, status: error.status }
    );
  }
  return new InferencePipelineError(
    `vertex claude request failed for ${model}: ${error instanceof Error ? error.message : 'unknown error'}`,
    'PROVIDER_ERROR',
    { model }
  );
}
