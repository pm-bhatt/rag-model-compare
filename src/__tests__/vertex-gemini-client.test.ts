const mockGenerateContent = jest.fn();
jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn().mockImplementation(() => ({
    models: { generateContent: mockGenerateContent },
  })),
}));

import { VertexGeminiClient } from '@/lib/rag-comparison/clients/vertex-gemini-client';

const okResponse = {
  text: 'gemini answer',
  usageMetadata: { promptTokenCount: 210, candidatesTokenCount: 55 },
  candidates: [{ finishReason: 'STOP' }],
};

describe('VertexGeminiClient', () => {
  beforeEach(() => mockGenerateContent.mockReset());

  const client = () =>
    new VertexGeminiClient({ project: 'p', location: 'europe-west2', model: 'gemini-3.1-pro' });

  it('generates and maps usageMetadata', async () => {
    mockGenerateContent.mockResolvedValue(okResponse);
    const result = await client().generate({ prompt: 'hi', temperature: 0.7, maxTokens: 800 });
    expect(result).toEqual({ text: 'gemini answer', inputTokens: 210, outputTokens: 55 });
    expect(mockGenerateContent).toHaveBeenCalledWith({
      model: 'gemini-3.1-pro',
      contents: 'hi',
      config: { temperature: 0.7, maxOutputTokens: 800 },
    });
  });

  it('throws CONTENT_REFUSED when generation is safety-blocked', async () => {
    mockGenerateContent.mockResolvedValue({
      text: '',
      candidates: [{ finishReason: 'SAFETY' }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 0 },
    });
    await expect(client().generate({ prompt: 'hi' })).rejects.toMatchObject({ code: 'CONTENT_REFUSED' });
  });

  it('throws EMPTY_RESPONSE on empty text without a safety block', async () => {
    mockGenerateContent.mockResolvedValue({ ...okResponse, text: '' });
    await expect(client().generate({ prompt: 'hi' })).rejects.toMatchObject({ code: 'EMPTY_RESPONSE' });
  });

  it('maps status 401 to AUTH_ERROR with remediation hint', async () => {
    mockGenerateContent.mockRejectedValue(Object.assign(new Error('UNAUTHENTICATED'), { status: 401 }));
    const err = await client().generate({ prompt: 'hi' }).catch((e) => e);
    expect(err.code).toBe('AUTH_ERROR');
    expect(err.message).toContain('gcloud auth application-default login');
  });

  it('maps status 403 to AUTH_ERROR with remediation hint', async () => {
    mockGenerateContent.mockRejectedValue(Object.assign(new Error('PERMISSION_DENIED'), { status: 403 }));
    const err = await client().generate({ prompt: 'hi' }).catch((e) => e);
    expect(err.code).toBe('AUTH_ERROR');
    expect(err.message).toContain('gcloud auth application-default login');
  });

  it('maps status 404 to MODEL_NOT_FOUND and 429 to RATE_LIMITED', async () => {
    mockGenerateContent.mockRejectedValue(Object.assign(new Error('not found'), { status: 404 }));
    await expect(client().generate({ prompt: 'hi' })).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' });
    mockGenerateContent.mockRejectedValue(Object.assign(new Error('quota'), { status: 429 }));
    await expect(client().generate({ prompt: 'hi' })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });
});
