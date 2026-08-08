const mockSearchQuery = jest.fn();
const mockFilterGet = jest.fn();
jest.mock('@/lib/rag-comparison/utils/pipeline-utils', () => {
  const actual = jest.requireActual('@/lib/rag-comparison/utils/pipeline-utils');
  return {
    ...actual,
    getOpenRAGClient: jest.fn(() => ({
      search: { query: mockSearchQuery },
      knowledgeFilters: { get: mockFilterGet },
    })),
  };
});

const mockGenerate = jest.fn();
jest.mock('@/lib/rag-comparison/clients/provider-registry', () => ({
  resolveInferenceClient: jest.fn(() => ({
    client: { generate: mockGenerate },
    parsed: { provider: 'claude', modelId: 'claude-opus-5' },
    config: { name: 'Claude Opus 5', provider: 'claude', contextWindow: 1_000_000, maxOutput: 128_000 },
  })),
}));

import { query } from '@/lib/rag-comparison/pipelines/rag-pipeline';

const CONFIG = { model: 'claude:claude-opus-5', topK: 5, temperature: 0.7 };

describe('rag-pipeline query (search + generate)', () => {
  beforeEach(() => {
    mockSearchQuery.mockReset();
    mockFilterGet.mockReset();
    mockGenerate.mockReset();
  });

  it('retrieves chunks, generates with the selected model, returns real metrics', async () => {
    mockSearchQuery.mockResolvedValue({
      results: [{ filename: 'kb.json', text: 'refunds take 5 days', score: 0.9 }],
    });
    mockGenerate.mockResolvedValue({ text: 'Refunds take 5 days.', inputTokens: 400, outputTokens: 20 });

    const result = await query('doc-1', 'refund time?', CONFIG);

    expect(mockSearchQuery).toHaveBeenCalledWith('refund time?', expect.objectContaining({ limit: 5 }));
    expect(mockGenerate).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: expect.stringContaining('refunds take 5 days') })
    );
    expect(result.answer).toBe('Refunds take 5 days.');
    expect(result.model).toBe('claude:claude-opus-5');
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0].content).toBe('refunds take 5 days');
    expect(result.metrics.tokens).toBe(420);
    expect(result.metrics.retrievalTime).toBeGreaterThanOrEqual(0);
    expect(result.metrics.generationTime).toBeGreaterThanOrEqual(0);
  });

  it('does not fabricate an embedding cost in the breakdown (matches headline metrics.cost)', async () => {
    // Regression: calculateCostBreakdown was called with includeEmbedding=true,
    // adding a hardcoded $0.0001 "embedding cost" that (a) diverged
    // breakdown.cost.totalCost from the headline metrics.cost, (b) broke the
    // rendered input+output=total formula, and (c) showed a nonzero cost for
    // free local models. Both totals are derived from the same pricing, so
    // they must never diverge.
    mockSearchQuery.mockResolvedValue({
      results: [{ filename: 'kb.json', text: 'refunds take 5 days', score: 0.9 }],
    });
    mockGenerate.mockResolvedValue({ text: 'Refunds take 5 days.', inputTokens: 400, outputTokens: 20 });

    const result = await query('doc-1', 'refund time?', CONFIG);

    const costBreakdown = result.metrics.breakdown?.cost;
    expect(costBreakdown).toBeDefined();
    expect(costBreakdown!.totalCost).toBeCloseTo(costBreakdown!.inputCost + costBreakdown!.outputCost, 10);
    expect(result.metrics.cost).toBeCloseTo(costBreakdown!.totalCost, 10);
  });

  it('uses the knowledge filter limit/scoreThreshold and passes filterId', async () => {
    mockFilterGet.mockResolvedValue({ name: 'f', queryData: { limit: 3, scoreThreshold: 0.6 } });
    mockSearchQuery.mockResolvedValue({ results: [{ filename: 'a', text: 't', score: 0.8 }] });
    mockGenerate.mockResolvedValue({ text: 'ok', inputTokens: 1, outputTokens: 1 });

    await query('doc-1', 'q', CONFIG, 'filter-123');

    expect(mockSearchQuery).toHaveBeenCalledWith('q', { limit: 3, scoreThreshold: 0.6, filterId: 'filter-123' });
  });

  it('throws NO_CHUNKS_RETRIEVED on empty results and never calls the model', async () => {
    mockSearchQuery.mockResolvedValue({ results: [] });
    await expect(query('doc-1', 'q', CONFIG)).rejects.toMatchObject({ code: 'NO_CHUNKS_RETRIEVED' });
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('propagates provider AUTH_ERROR untouched (no silent substitution)', async () => {
    mockSearchQuery.mockResolvedValue({ results: [{ filename: 'a', text: 't', score: 0.9 }] });
    const { InferencePipelineError } = jest.requireActual('@/lib/rag-comparison/clients/inference-client');
    // Reference equality (not just a matching `code`) proves the error was rethrown as-is and
    // never re-wrapped into a RAGPipelineError with a structurally-identical `code` field —
    // the exact silent-substitution regression this test exists to catch.
    const authError = new InferencePipelineError('denied', 'AUTH_ERROR');
    mockGenerate.mockRejectedValue(authError);
    await expect(query('doc-1', 'q', CONFIG)).rejects.toBe(authError);
  });

  it('falls back to token estimation when the provider does not report usage', async () => {
    mockSearchQuery.mockResolvedValue({
      results: [{ filename: 'kb.json', text: 'refunds take 5 days', score: 0.9 }],
    });
    // No inputTokens/outputTokens on the response — must engage the estimateTokens fallback.
    mockGenerate.mockResolvedValue({ text: 'answer' });

    const result = await query('doc-1', 'refund time?', CONFIG);

    expect(result.answer).toBe('answer');
    expect(result.metrics.tokens).toEqual(expect.any(Number));
    expect(result.metrics.tokens).toBeGreaterThan(0);
  });
});
