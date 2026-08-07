const mockCreate = jest.fn();
jest.mock('@anthropic-ai/vertex-sdk', () => ({
  AnthropicVertex: jest.fn().mockImplementation(() => ({
    messages: { create: mockCreate },
  })),
}));

import Anthropic from '@anthropic-ai/sdk';
import { VertexClaudeClient } from '@/lib/rag-comparison/clients/vertex-claude-client';

function apiError(Ctor: any, status: number, message: string) {
  // SDK error constructors: (status, error, message, headers). `headers` must be a
  // Headers-like object (APIError reads `headers?.get('request-id')`) — a bare `{}`
  // throws "headers?.get is not a function" at runtime against installed SDK 0.115.0.
  return new Ctor(status, { type: 'error', error: { type: 'x', message } }, message, new Headers());
}

const okMessage = {
  content: [{ type: 'text', text: 'the answer' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 321, output_tokens: 45 },
};

describe('VertexClaudeClient', () => {
  beforeEach(() => mockCreate.mockReset());

  const client = () =>
    new VertexClaudeClient({ projectId: 'p', region: 'eu', model: 'claude-opus-5' });

  it('generates and maps real usage', async () => {
    mockCreate.mockResolvedValue(okMessage);
    const result = await client().generate({ prompt: 'hi', temperature: 0.7, maxTokens: 1000 });
    expect(result).toEqual({ text: 'the answer', inputTokens: 321, outputTokens: 45 });
  });

  it('never sends sampling or thinking parameters', async () => {
    mockCreate.mockResolvedValue(okMessage);
    await client().generate({ prompt: 'hi', temperature: 0.9, maxTokens: 500 });
    const body = mockCreate.mock.calls[0][0];
    expect(body).toEqual({
      model: 'claude-opus-5',
      max_tokens: 500,
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('thinking');
  });

  it('throws CONTENT_REFUSED on stop_reason refusal', async () => {
    mockCreate.mockResolvedValue({ ...okMessage, content: [], stop_reason: 'refusal' });
    await expect(client().generate({ prompt: 'hi' })).rejects.toMatchObject({
      name: 'InferencePipelineError',
      code: 'CONTENT_REFUSED',
    });
  });

  it('throws EMPTY_RESPONSE when claude returns no text content', async () => {
    mockCreate.mockResolvedValue({ ...okMessage, content: [], stop_reason: 'end_turn' });
    await expect(client().generate({ prompt: 'hi' })).rejects.toMatchObject({
      name: 'InferencePipelineError',
      code: 'EMPTY_RESPONSE',
    });
  });

  it('maps 401/403 to AUTH_ERROR with an ADC remediation hint', async () => {
    mockCreate.mockRejectedValue(apiError(Anthropic.PermissionDeniedError, 403, 'denied'));
    const err = await client().generate({ prompt: 'hi' }).catch((e) => e);
    expect(err.code).toBe('AUTH_ERROR');
    expect(err.message).toContain('gcloud auth application-default login');
  });

  it('maps 401 to AUTH_ERROR with an ADC remediation hint', async () => {
    mockCreate.mockRejectedValue(apiError(Anthropic.AuthenticationError, 401, 'unauthorized'));
    const err = await client().generate({ prompt: 'hi' }).catch((e) => e);
    expect(err.code).toBe('AUTH_ERROR');
    expect(err.message).toContain('gcloud auth application-default login');
  });

  it('maps 404 to MODEL_NOT_FOUND', async () => {
    mockCreate.mockRejectedValue(apiError(Anthropic.NotFoundError, 404, 'no such model'));
    await expect(client().generate({ prompt: 'hi' })).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' });
  });

  it('maps 429 to RATE_LIMITED', async () => {
    mockCreate.mockRejectedValue(apiError(Anthropic.RateLimitError, 429, 'slow down'));
    await expect(client().generate({ prompt: 'hi' })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });
});
