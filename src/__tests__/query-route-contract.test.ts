/**
 * Pins the query route's SSE wire contract (Task 11's rag/directA/directB shape) so the
 * upcoming UI rework (Task 13) has a regression net to build against.
 *
 * rag-pipeline.ts and direct-pipeline.ts are mocked wholesale (module factories, no
 * requireActual) — their real implementations, and therefore their transitive '@/lib/env'
 * import (which validates required env vars eagerly at import time and throws outside a
 * configured environment, per direct-pipeline-query.test.ts), never load. No '@/lib/env'
 * mock is needed here as a result — confirmed by running this suite standalone.
 */

const mockRagQuery = jest.fn();
jest.mock('@/lib/rag-comparison/pipelines/rag-pipeline', () => ({
  query: (...args: unknown[]) => mockRagQuery(...args),
}));

const mockDirectQuery = jest.fn();
jest.mock('@/lib/rag-comparison/pipelines/direct-pipeline', () => ({
  query: (...args: unknown[]) => mockDirectQuery(...args),
}));

const mockGetDocument = jest.fn();
const mockDebugStorage = jest.fn();
jest.mock('@/lib/rag-comparison/processing/document-storage', () => ({
  getDocument: (...args: unknown[]) => mockGetDocument(...args),
  debugStorage: (...args: unknown[]) => mockDebugStorage(...args),
}));

import { NextRequest } from 'next/server';
import { POST } from '@/app/api/rag-comparison/query/route';
import { InferencePipelineError } from '@/lib/rag-comparison/clients/inference-client';
import { PipelineType } from '@/types/processing-events';

const RAG_FIXTURE = {
  answer: 'rag answer',
  sources: [],
  model: 'claude:claude-opus-5',
  metrics: { retrievalTime: 5, generationTime: 10, tokens: 15, cost: 0.001 },
  processingEvents: [],
};

const DIRECT_A_FIXTURE = {
  answer: 'direct A answer',
  model: 'claude:claude-opus-5',
  metrics: { generationTime: 8, tokens: 12, cost: 0.0005, contextWindowUsage: 1 },
  processingEvents: [],
};

const STORED_DOC = {
  content: 'stored content (unused — request supplies processedContent)',
  metadata: {
    filename: 'doc.txt',
    size: 10,
    mimeType: 'text/plain',
    uploadedAt: new Date('2026-08-01T00:00:00Z'),
    chunkCount: 1,
    totalTokens: 10,
    strategy: 'fixed' as const,
  },
  filterId: 'filter-abc',
};

/** Splits the raw SSE body into parsed frame objects, asserting the `data: <json>\n\n` shape. */
function parseSseFrames(raw: string): Array<Record<string, unknown>> {
  return raw
    .split('\n\n')
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length > 0)
    .map((chunk) => {
      expect(chunk.startsWith('data: ')).toBe(true);
      return JSON.parse(chunk.slice('data: '.length));
    });
}

function buildRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/rag-comparison/query', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

describe('query route SSE wire contract', () => {
  beforeEach(() => {
    mockRagQuery.mockReset();
    mockDirectQuery.mockReset();
    mockGetDocument.mockReset();
    mockDebugStorage.mockReset();
    mockGetDocument.mockReturnValue(STORED_DOC);
  });

  it('streams rag/directA success frames, a directB failure frame, then complete', async () => {
    mockRagQuery.mockResolvedValue(RAG_FIXTURE);
    // Same directQuery mock backs both Direct A and Direct B calls — the route distinguishes
    // them via the 6th (pipeline) argument, so the mock must branch on it too.
    mockDirectQuery.mockImplementation((..._args: unknown[]) => {
      const pipeline = _args[5];
      if (pipeline === PipelineType.DIRECT_B) {
        return Promise.reject(new InferencePipelineError('quota', 'RATE_LIMITED'));
      }
      return Promise.resolve(DIRECT_A_FIXTURE);
    });

    const request = buildRequest({
      documentId: 'doc-1',
      query: 'q',
      processedContent: 'content',
      modelA: 'claude:claude-opus-5',
      modelB: 'gemini:gemini-3.1-pro',
    });

    const response = await POST(request);
    const frames = parseSseFrames(await response.text());

    const ragFrame = frames.find((f) => f.type === 'rag');
    const directAFrame = frames.find((f) => f.type === 'directA');
    const directBFrame = frames.find((f) => f.type === 'directB');

    expect(ragFrame).toMatchObject({ type: 'rag', success: true, data: RAG_FIXTURE });
    expect(directAFrame).toMatchObject({ type: 'directA', success: true, data: DIRECT_A_FIXTURE });
    expect(directBFrame).toMatchObject({
      type: 'directB',
      success: false,
      error: 'quota',
      code: 'RATE_LIMITED',
    });

    // The complete frame is enqueued only after Promise.allSettled resolves every pipeline —
    // it must be the final frame on the wire, not merely present.
    expect(frames[frames.length - 1]).toEqual({ type: 'complete' });

    // Pin the modelA/modelB -> per-pipeline config wiring introduced in Task 11: RAG and
    // Direct A both receive Model A; Direct B receives Model B.
    expect(mockRagQuery).toHaveBeenCalledWith(
      'doc-1',
      'q',
      expect.objectContaining({ model: 'claude:claude-opus-5' }),
      'filter-abc',
      expect.any(Function)
    );
    expect(mockDirectQuery).toHaveBeenCalledWith(
      'doc-1',
      'content',
      'q',
      expect.objectContaining({ model: 'claude:claude-opus-5' }),
      expect.any(Function),
      PipelineType.DIRECT_A
    );
    expect(mockDirectQuery).toHaveBeenCalledWith(
      'doc-1',
      'content',
      'q',
      expect.objectContaining({ model: 'gemini:gemini-3.1-pro' }),
      expect.any(Function),
      PipelineType.DIRECT_B
    );
  });

  it('rejects an unqualified modelA with a 400 validation error', async () => {
    const request = buildRequest({
      documentId: 'doc-1',
      query: 'q',
      processedContent: 'content',
      modelA: 'gpt-4o',
    });

    const response = await POST(request);

    expect(response.status).toBe(400);
    const json = await response.json();
    expect(json.success).toBe(false);
    expect(json.error).toContain('modelA must be provider:modelId');

    // Schema validation fails before any pipeline is invoked.
    expect(mockRagQuery).not.toHaveBeenCalled();
    expect(mockDirectQuery).not.toHaveBeenCalled();
  });
});
