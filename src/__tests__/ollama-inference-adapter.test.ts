import { OllamaInferenceAdapter } from '@/lib/rag-comparison/clients/ollama-inference-adapter';
import { InferencePipelineError } from '@/lib/rag-comparison/clients/inference-client';
import type { OllamaClient } from '@/lib/rag-comparison/clients/ollama-client';
import { OllamaPipelineError } from '@/types/ollama';

function mockOllama(generate: jest.Mock): OllamaClient {
  return { generate } as unknown as OllamaClient;
}

const okResponse = {
  model: 'gpt-oss:20b',
  created_at: 'now',
  response: 'answer text',
  done: true,
  prompt_eval_count: 120,
  eval_count: 34,
};

describe('OllamaInferenceAdapter', () => {
  it('maps a successful generate to InferenceResponse with real token counts', async () => {
    const generate = jest.fn().mockResolvedValue(okResponse);
    const adapter = new OllamaInferenceAdapter(mockOllama(generate), 'gpt-oss:20b');
    const result = await adapter.generate({ prompt: 'p', temperature: 0.7, maxTokens: 100 });
    expect(result).toEqual({ text: 'answer text', inputTokens: 120, outputTokens: 34 });
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'gpt-oss:20b', prompt: 'p', options: expect.objectContaining({ temperature: 0.7, num_predict: 100 }) })
    );
  });

  it('retries once when the first response is empty', async () => {
    const generate = jest
      .fn()
      .mockResolvedValueOnce({ ...okResponse, response: '   ' })
      .mockResolvedValueOnce(okResponse);
    const adapter = new OllamaInferenceAdapter(mockOllama(generate), 'gpt-oss:20b');
    const result = await adapter.generate({ prompt: 'p' });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(result.text).toBe('answer text');
  });

  it('throws EMPTY_RESPONSE when the retry is also empty', async () => {
    const generate = jest.fn().mockResolvedValue({ ...okResponse, response: '' });
    const adapter = new OllamaInferenceAdapter(mockOllama(generate), 'gpt-oss:20b');
    await expect(adapter.generate({ prompt: 'p' })).rejects.toMatchObject({
      name: 'InferencePipelineError',
      code: 'EMPTY_RESPONSE',
    });
  });

  it('maps OllamaPipelineError TIMEOUT to InferencePipelineError TIMEOUT', async () => {
    const generate = jest.fn().mockRejectedValue(new OllamaPipelineError('Request timeout', 'TIMEOUT'));
    const adapter = new OllamaInferenceAdapter(mockOllama(generate), 'gpt-oss:20b');
    await expect(adapter.generate({ prompt: 'p' })).rejects.toMatchObject({ code: 'TIMEOUT' });
  });

  it('maps other Ollama errors to PROVIDER_ERROR and preserves the message', async () => {
    const generate = jest.fn().mockRejectedValue(new OllamaPipelineError('boom', 'OLLAMA_API_ERROR'));
    const adapter = new OllamaInferenceAdapter(mockOllama(generate), 'gpt-oss:20b');
    const err = await adapter.generate({ prompt: 'p' }).catch((e) => e);
    expect(err).toBeInstanceOf(InferencePipelineError);
    expect(err.code).toBe('PROVIDER_ERROR');
    expect(err.message).toContain('boom');
  });
});
