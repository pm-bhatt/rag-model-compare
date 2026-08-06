import { OllamaClient } from './ollama-client';
import { InferenceClient, InferenceRequest, InferenceResponse, InferencePipelineError } from './inference-client';
import { OllamaPipelineError } from '@/types/ollama';

const EMPTY_RETRY_DELAY_MS = 100;

/**
 * Adapts the low-level OllamaClient to the InferenceClient interface.
 * Carries the empty-response retry (Ollama occasionally returns an empty
 * first response on large contexts; its API is stateless so the full prompt
 * is resent once after a brief delay).
 */
export class OllamaInferenceAdapter implements InferenceClient {
  constructor(
    private readonly client: OllamaClient,
    private readonly model: string
  ) {}

  async generate(req: InferenceRequest): Promise<InferenceResponse> {
    try {
      let response = await this.callOllama(req);
      if (!response.response || response.response.trim().length === 0) {
        await new Promise((resolve) => setTimeout(resolve, EMPTY_RETRY_DELAY_MS));
        response = await this.callOllama(req);
      }
      if (!response.response || response.response.trim().length === 0) {
        throw new InferencePipelineError(
          `ollama returned an empty response twice for model ${this.model}`,
          'EMPTY_RESPONSE',
          { model: this.model }
        );
      }
      return {
        text: response.response,
        inputTokens: response.prompt_eval_count,
        outputTokens: response.eval_count,
      };
    } catch (error) {
      throw mapOllamaError(error, this.model);
    }
  }

  private callOllama(req: InferenceRequest) {
    return this.client.generate({
      model: this.model,
      prompt: req.prompt,
      options: {
        temperature: req.temperature,
        num_predict: req.maxTokens,
      },
    });
  }
}

function mapOllamaError(error: unknown, model: string): InferencePipelineError {
  if (error instanceof InferencePipelineError) return error;
  if (error instanceof OllamaPipelineError) {
    const code = error.code === 'TIMEOUT' ? 'TIMEOUT' : 'PROVIDER_ERROR';
    return new InferencePipelineError(`ollama generation failed: ${error.message}`, code, {
      model,
      ollamaCode: error.code,
    });
  }
  return new InferencePipelineError(
    `ollama generation failed: ${error instanceof Error ? error.message : 'unknown error'}`,
    'PROVIDER_ERROR',
    { model }
  );
}
