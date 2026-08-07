// direct-pipeline.ts keeps a direct `OLLAMA_CONFIG` import from '@/lib/env' for loadDocument's
// advisory reference limit (see file header). env.ts validates required env vars eagerly at
// import time, which throws in this test environment — mock it the same way
// provider-registry.test.ts does.
jest.mock('@/lib/env', () => ({
  env: { OPENRAG_URL: 'http://x', OPENRAG_API_KEY: 'k', GOOGLE_CLOUD_PROJECT: 'test-project' },
  VERTEX_CONFIG: { project: 'test-project', claudeRegion: 'eu', geminiLocation: 'europe-west2' },
  OLLAMA_CONFIG: { baseUrl: 'http://localhost:11434', defaultModel: 'llama3.2', timeout: 120000, debugLogging: false },
}));

const mockGenerate = jest.fn();
jest.mock('@/lib/rag-comparison/clients/provider-registry', () => ({
  resolveInferenceClient: jest.fn(() => ({
    client: { generate: mockGenerate },
    parsed: { provider: 'gemini', modelId: 'gemini-3.1-pro' },
    config: { name: 'Gemini 3.1 Pro', provider: 'gemini', contextWindow: 1_048_576, maxOutput: 65_536 },
  })),
}));

// checkContextLimitOptimized sources the context window from this side-effect-free catalog
// lookup, never from resolveInferenceClient — constructing a real provider client just to
// measure a document's size, then never calling generate() on it if the check fails, would
// leave a Vertex SDK client's internal unawaited auth promise permanently unobserved (crash
// risk on later rejection). Default to the real implementation; test 2 overrides it once.
jest.mock('@/lib/constants/inference-models', () => {
  const actual = jest.requireActual('@/lib/constants/inference-models');
  return {
    ...actual,
    getInferenceContextWindow: jest.fn(actual.getInferenceContextWindow),
  };
});

import { query } from '@/lib/rag-comparison/pipelines/direct-pipeline';

const { resolveInferenceClient } = jest.requireMock('@/lib/rag-comparison/clients/provider-registry');
const { getInferenceContextWindow } = jest.requireMock('@/lib/constants/inference-models');

const CONFIG = { model: 'gemini:gemini-3.1-pro', temperature: 0.7, maxTokens: 1000 };

describe('direct-pipeline query (provider-parameterized full context)', () => {
  beforeEach(() => {
    mockGenerate.mockReset();
    resolveInferenceClient.mockClear();
    getInferenceContextWindow.mockClear();
  });

  it('sends the full document prompt to the resolved provider and returns DirectResult', async () => {
    mockGenerate.mockResolvedValue({ text: 'full-context answer', inputTokens: 900, outputTokens: 40 });
    const result = await query('doc-1', 'the whole JSON knowledge file', 'what are support hours?', CONFIG);
    expect(mockGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: expect.stringContaining('the whole JSON knowledge file'),
        temperature: 0.7,
        maxTokens: 1000,
      })
    );
    expect(result.answer).toBe('full-context answer');
    expect(result.model).toBe('gemini:gemini-3.1-pro');
    expect(result.metrics.tokens).toBe(940);
    expect(result.metrics.contextWindowUsage).toBeGreaterThan(0);
  });

  it('rejects content exceeding the model context window with CONTEXT_LIMIT_EXCEEDED', async () => {
    // Trip the limit via the catalog lookup, not via resolveInferenceClient — proves the check
    // happens without ever resolving/constructing a provider client (see the module mock above).
    getInferenceContextWindow.mockReturnValueOnce(100);

    await expect(query('doc-1', 'x'.repeat(10_000), 'q', CONFIG)).rejects.toMatchObject({
      code: 'CONTEXT_LIMIT_EXCEEDED',
    });
    expect(mockGenerate).not.toHaveBeenCalled();
    expect(resolveInferenceClient).not.toHaveBeenCalled();
  });

  it('propagates provider errors untouched', async () => {
    const { InferencePipelineError } = jest.requireActual('@/lib/rag-comparison/clients/inference-client');
    mockGenerate.mockRejectedValue(new InferencePipelineError('quota', 'RATE_LIMITED'));
    await expect(query('doc-1', 'content', 'q', CONFIG)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  // Lesson from Task 8's review: cover the estimateTokens fallback explicitly — a provider
  // response that omits usage counts must not produce a zero/undefined token metric.
  it('falls back to token estimation when the provider does not report usage', async () => {
    mockGenerate.mockResolvedValue({ text: 'answer without provider usage counts' });

    const result = await query('doc-1', 'some document content for token estimation', 'a question', CONFIG);

    expect(result.answer).toBe('answer without provider usage counts');
    expect(result.metrics.tokens).toEqual(expect.any(Number));
    expect(result.metrics.tokens).toBeGreaterThan(0);
  });

  // Lesson from Task 8's review: reference equality (not just a matching `code`) proves the
  // error was rethrown as-is and never re-wrapped into a new error with a structurally-identical
  // `code` field — the exact silent-substitution regression this test exists to catch.
  it('propagates the exact provider error instance by reference', async () => {
    const { InferencePipelineError } = jest.requireActual('@/lib/rag-comparison/clients/inference-client');
    const providerError = new InferencePipelineError('rate limited', 'RATE_LIMITED');
    mockGenerate.mockRejectedValue(providerError);

    await expect(query('doc-1', 'content', 'q', CONFIG)).rejects.toBe(providerError);
  });
});
